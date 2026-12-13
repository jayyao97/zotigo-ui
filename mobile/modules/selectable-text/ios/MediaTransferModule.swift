import AVFoundation
import ExpoModulesCore
import ExpoVideo
import UniformTypeIdentifiers

// Never forward daemon or gateway credentials (or the upload) to a redirect.
private class DirectRequests: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
  func urlSession(_ session: URLSession, task: URLSessionTask,
                  willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                  completionHandler: @escaping (URLRequest?) -> Void) {
    completionHandler(nil)
  }
}

public class MediaTransferModule: Module {
  private var uploads: [String: URLSessionUploadTask] = [:]
  private var players: [String: VideoTransport] = [:]

  public func definition() -> ModuleDefinition {
    Name("ZotigoMediaTransfer")

    // Enqueue start and cancel on the same queue, including when the user
    // switches connections while the JS call is crossing the native bridge.
    AsyncFunction("upload") { [self] (id: String, url: URL, headers: [String: String], file: URL, promise: Promise) in
      let session = URLSession(configuration: .ephemeral, delegate: DirectRequests(), delegateQueue: .main)
      var request = URLRequest(url: url)
      request.httpMethod = "POST"
      request.allHTTPHeaderFields = headers
      let task = session.uploadTask(with: request, fromFile: file) { [weak self] data, response, error in
        self?.uploads.removeValue(forKey: id)
        if let error {
          promise.reject(error)
        } else if let http = response as? HTTPURLResponse {
          promise.resolve(["status": http.statusCode, "body": String(decoding: data ?? Data(), as: UTF8.self)])
        } else {
          promise.reject(URLError(.badServerResponse))
        }
      }
      self.uploads[id] = task
      task.resume()
      session.finishTasksAndInvalidate()
    }.runOnQueue(.main)

    AsyncFunction("cancel") { (id: String) in
      self.uploads[id]?.cancel()
    }.runOnQueue(.main)

    Function("open") { (url: URL, headers: [String: String], size: Int64, mediaType: String) -> String in
      let player = VideoTransport(url, headers, size, mediaType)
      self.players[player.identifier] = player
      VideoAssetTransportRegistry.registerProvider(player)
      return player.identifier
    }
    Function("close") { (id: String) in
      VideoAssetTransportRegistry.unregisterProvider(withId: id)
      self.players.removeValue(forKey: id)?.stop()
    }
    OnDestroy {
      for player in self.players.values {
        VideoAssetTransportRegistry.unregisterProvider(withId: player.identifier)
        player.stop()
      }
      DispatchQueue.main.async { self.uploads.values.forEach { $0.cancel() } }
    }
  }
}

// AVFoundation only sees an opaque local identifier. Each seek goes to the
// original authenticated daemon, with no full-file buffer or shared cache.
private final class VideoTransport: DirectRequests, VideoAssetTransportProvider, AVAssetResourceLoaderDelegate, URLSessionDataDelegate, @unchecked Sendable {
  let identifier = "zotigo-video://local/" + UUID().uuidString
  let priority = 100
  private let request: URLRequest
  private let size: Int64
  private let contentType: String
  private var stopped = false
  private var session: URLSession!
  private var requests: [URLSessionDataTask: AVAssetResourceLoadingRequest] = [:]

  init(_ url: URL, _ headers: [String: String], _ size: Int64, _ mediaType: String) {
    var request = URLRequest(url: url)
    request.allHTTPHeaderFields = headers
    request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
    self.request = request
    self.size = size
    contentType = UTType(mimeType: mediaType)?.identifier ?? UTType.movie.identifier
    super.init()
    session = URLSession(configuration: .ephemeral, delegate: self, delegateQueue: .main)
  }

  func stop() {
    // AVFoundation may have queued another seek while the view was closing.
    DispatchQueue.main.async {
      self.stopped = true
      self.session.invalidateAndCancel()
    }
  }

  func makeLoadPlan(for source: VideoAssetSourceDescriptor) -> VideoAssetLoadPlan? {
    guard source.url.absoluteString == identifier else { return nil }
    return VideoAssetLoadPlan(assetURL: source.url, resourceLoaderDelegate: self, resourceLoaderQueue: .main)
  }

  func resourceLoader(_ loader: AVAssetResourceLoader, shouldWaitForLoadingOfRequestedResource item: AVAssetResourceLoadingRequest) -> Bool {
    if stopped {
      item.finishLoading(with: URLError(.cancelled))
      return true
    }
    if let info = item.contentInformationRequest {
      info.contentType = contentType
      info.contentLength = size
      info.isByteRangeAccessSupported = true
      item.finishLoading()
      return true
    }
    guard let data = item.dataRequest else { return false }
    let start = data.currentOffset
    let end = data.requestsAllDataToEndOfResource ? size : min(size, data.requestedOffset + Int64(data.requestedLength))
    guard start >= 0, start < end else { item.finishLoading(); return true }
    var range = request
    range.setValue("bytes=\(start)-\(end - 1)", forHTTPHeaderField: "Range")
    let task = session.dataTask(with: range)
    requests[task] = item
    task.resume()
    return true
  }

  func resourceLoader(_ loader: AVAssetResourceLoader, didCancel item: AVAssetResourceLoadingRequest) {
    if let task = requests.first(where: { $0.value === item })?.key {
      requests.removeValue(forKey: task)
      task.cancel()
    }
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                  completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
    guard let http = response as? HTTPURLResponse, http.statusCode == 206,
          let range = dataTask.originalRequest?.value(forHTTPHeaderField: "Range"),
          http.value(forHTTPHeaderField: "Content-Range") == "bytes \(range.dropFirst(6))/\(size)" else {
      completionHandler(.cancel)
      return
    }
    completionHandler(.allow)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    requests[dataTask]?.dataRequest?.respond(with: data)
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    guard let dataTask = task as? URLSessionDataTask, let item = requests.removeValue(forKey: dataTask) else { return }
    if let error { item.finishLoading(with: error) } else { item.finishLoading() }
  }
}
