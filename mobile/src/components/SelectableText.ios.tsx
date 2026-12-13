import { requireNativeView } from "expo";
import { t } from "@zotigo/shared/i18n/index";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocale } from "../platform/i18n";
import { Text, View, type NativeSyntheticEvent, type ViewProps } from "react-native";
import type { SelectionRun, SelectionAction } from "../core/selectionRuns";
import { deferNativeText } from "../core/deferredWork";
export type SelectableTextProps = {
  fitContent?: boolean;
  monospace?: boolean;
  allowReference?: boolean;
  highlight?: string;
  runs: SelectionRun[];
  fontSize?: number;
  lineHeight?: number;
  textColor: string;
  linkColor: string;
  /** `menu` is a long press: offer the link's actions rather than opening it. */
  onLink: (url: string, menu?: boolean) => boolean;
  onAction?: (action: SelectionAction) => void;
  onSelecting?: () => void;
};
const NativeText = requireNativeView<
  ViewProps & {
    allowReference: boolean;
    menuTitles: Record<string, string>;
    monospace?: boolean;
    highlight?: string;
    runs: SelectionRun[];
    fontSize: number;
    lineHeight: number;
    textColor: string;
    linkColor: string;
    onMeasure: (
      e: NativeSyntheticEvent<{ height: number; width: number }>,
    ) => void;
    onLink: (e: NativeSyntheticEvent<{ url: string; menu?: boolean }>) => void;
    onAction: (e: NativeSyntheticEvent<SelectionAction>) => void;
    onSelecting: () => void;
  }
>("ZotigoSelectableText");

// The native view's code runs: monospaced at 0.875 of the size, on this gray.
const codeBackground = "#2e2e2e";

/**
 * Paragraph text with the custom selection menu (add to conversation, copy,
 * translate).
 *
 * Creating the UIKit text view is the costly part of opening a conversation,
 * dozens per screen, and it only knows its height after a native layout pass.
 * So a paragraph first renders as plain text, which React Native lays out at
 * its real height in the same frame, and the selectable view replaces it a
 * moment later (see `deferNativeText`). The swap happens only once that view
 * has measured itself, so rows never show at a placeholder height.
 */
export function SelectableText({
  fitContent = false,
  allowReference = true,
  fontSize = 16,
  lineHeight = 26,
  onLink,
  onAction,
  onSelecting,
  ...props
}: SelectableTextProps) {
  const locale = useLocale();
  const menuTitles = useMemo(
    () => ({
      reference: t("conversationTools.addToConversation"),
      copy: t("app.copy"),
      translate: t("conversationTools.translate"),
    }),
    [locale],
  );
  const [upgraded, setUpgraded] = useState(false);
  const [size, setSize] = useState<{ height: number; width: number } | null>(null);
  useEffect(() => deferNativeText(() => setUpgraded(true)), []);
  const shown = size !== null;
  // A press on the plain text (a link, a long press to select) must not lose
  // its view mid-gesture: a measurement that arrives then waits for the
  // touch to end before the swap.
  const touching = useRef(false);
  const measured = useRef<{ height: number; width: number } | null>(null);
  // Only a pending swap is applied here; later measurements set the size as
  // they arrive.
  const settle = () => {
    const wasTouching = touching.current;
    touching.current = false;
    if (wasTouching && !shown && measured.current) setSize(measured.current);
  };
  return (
    <View
      // Touches on the plain text bubble here; these only observe them.
      onTouchStart={() => { if (!shown) touching.current = true; }}
      onTouchEnd={settle}
      onTouchCancel={settle}
      style={
        shown
          ? { height: size.height, width: fitContent && size.width > 0 ? size.width : "100%", maxWidth: "100%" }
          : { maxWidth: "100%" }
      }
    >
      {!shown && (
        <Text
          selectable
          style={{ fontSize, lineHeight, color: props.textColor }}
        >
          {props.runs.map((run, index) => (
            <Text
              key={index}
              onPress={run.link ? () => onLink(run.link!) : undefined}
              onLongPress={run.link ? () => onLink(run.link!, true) : undefined}
              style={{
                fontWeight: run.bold ? "600" : "400",
                fontStyle: run.italic ? "italic" : "normal",
                fontFamily: run.code || props.monospace ? "Menlo" : undefined,
                fontSize: run.code ? fontSize * 0.875 : undefined,
                backgroundColor: run.code ? codeBackground : undefined,
                color: run.link ? props.linkColor : run.color ?? props.textColor,
                textDecorationLine: run.link
                  ? "underline"
                  : run.strike
                    ? "line-through"
                    : "none",
              }}
            >
              {run.text}
            </Text>
          ))}
        </Text>
      )}
      {upgraded && (
        <NativeText
          {...props}
          allowReference={allowReference}
          menuTitles={onAction ? menuTitles : {}}
          fontSize={fontSize}
          lineHeight={lineHeight}
          // Until it has measured, it sits invisibly over the plain text at
          // that text's width.
          style={
            shown
              ? { height: size.height, width: "100%" }
              : { position: "absolute", top: 0, left: 0, right: 0, height: 1, opacity: 0 }
          }
          onMeasure={(e) => {
            measured.current = e.nativeEvent;
            if (!touching.current || shown) setSize(e.nativeEvent);
          }}
          onLink={(e) => onLink(e.nativeEvent.url, !!e.nativeEvent.menu)}
          onAction={(e) => onAction?.(e.nativeEvent)}
          onSelecting={() => onSelecting?.()}
        />
      )}
    </View>
  );
}
