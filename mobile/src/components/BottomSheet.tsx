import { t } from "@zotigo/shared/i18n/index";
import { DetailPaneInsetContext } from "../platform/context";
import { useLocale } from "../platform/i18n";
import type { LucideIcon } from "lucide-react-native";
import { useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  AccessibilityInfo,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import X from "lucide-react-native/icons/x";
import Check from "lucide-react-native/icons/check";
import ChevronLeft from "lucide-react-native/icons/chevron-left";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import { colors, IconButton, space, styles } from "./ui";

/** Keep the underlying conversation visible; long pickers scroll inside the sheet. */
export function BottomSheet({
  visible,
  title,
  navigation,
  stack,
  onClose,
  back,
  onDismiss,
  children,
  disabled = false,
  scroll = true,
  anchorRef,
}: {
  visible: boolean;
  title: string;
  /** Keep the picker mounted while its confirmation is the visible step. */
  navigation?: {
    /** Optional trailing action on the root page, outside its scroll area. */
    action?: ReactNode;
    contentKey?: string;
    step?: {
      title: string;
      backLabel: string;
      onBack: () => void;
      action: ReactNode;
      content: ReactNode;
    };
  };
  /** A fixed-height navigation stack supplies its own sliding headers and content. */
  stack?: ReactNode;
  onClose: () => void;
  back?: { label: string; onPress: () => void };
  onDismiss?: () => void;
  children: ReactNode;
  disabled?: boolean;
  /** Pages supply their own scroll views so Back retains each reading position. */
  scroll?: boolean | "pages";
  anchorRef?: RefObject<View | null>;
}) {
  useLocale();
  const insets = useSafeAreaInsets();
  const { width, height, fontScale } = useWindowDimensions();
  const step = navigation?.step;
  const heading = useRef<Text>(null);
  const inStep = !!step;
  const page = step ? "step" : navigation?.contentKey;
  const previousPage = useRef<string | undefined>(undefined);
  useEffect(() => {
    const changed = previousPage.current !== page;
    previousPage.current = page;
    if (!changed || !visible || Platform.OS !== "ios") return;
    const frame = requestAnimationFrame(() => {
      if (heading.current) AccessibilityInfo.sendAccessibilityEvent(heading.current, "focus");
    });
    return () => cancelAnimationFrame(frame);
  }, [page, visible]);
  const goBack = step?.onBack ?? back?.onPress ?? onClose;
  const detailInset = useContext(DetailPaneInsetContext);
  const wide = anchorRef ? detailInset > 0 : width >= 768;
  const [positioned, setPositioned] = useState(false);
  const [anchor, setAnchor] = useState<{
    x: number;
    width: number;
  }>();
  useEffect(() => {
    // Native Modal keeps its content mounted during the dismiss animation.
    if (!visible) {
      setPositioned(false);
      return;
    }
    if (!wide || !anchorRef) {
      // Keep an already open Modal mounted when resizing into two panes.
      setPositioned(true);
      setAnchor(undefined);
      return;
    }
    let active = true;
    const measure = () =>
      anchorRef.current?.measureInWindow((x, _y, w) => {
        if (active && w > 0) {
          setAnchor({ x, width: w });
          setPositioned(true);
        }
      });
    const frame = requestAnimationFrame(measure);
    const keyboard = Keyboard.addListener("keyboardDidHide", measure);
    return () => {
      active = false;
      cancelAnimationFrame(frame);
      keyboard.remove();
    };
  }, [visible, wide, width, height, detailInset, anchorRef]);
  // A resize can reach React before measureInWindow returns. Clamp even
  // the previous measurement to the current pane and center the first
  // frame of a compact-to-split transition within that pane.
  const anchored = wide && !!anchorRef;
  const detailWidth = width - detailInset;
  const panelWidth = anchored
    ? Math.min(anchor?.width ?? 560, detailWidth - 2 * space.md)
    : undefined;
  const left = panelWidth === undefined ? undefined : anchor
    ? Math.max(detailInset + space.md, Math.min(width - panelWidth - space.md, anchor.x + anchor.width - panelWidth))
    : detailInset + (detailWidth - panelWidth) / 2;
  // Keep the header controls fixed and move the title into scrollable
  // content if the model panel is narrow or the user prefers larger text.
  const separateTitle = (inStep || !!navigation?.action) &&
    (fontScale > 1.2 || (panelWidth ?? width) / fontScale < (inStep ? 350 : 380));
  const closeButton = (
    <IconButton outlined={!!navigation} icon={X} label={t("mobile.closeSheet")} disabled={disabled} onPress={onClose} />
  );
  return (
    <Modal
      visible={visible && (!wide || !anchorRef || positioned)}
      transparent
      animationType="slide"
      onDismiss={onDismiss}
      onRequestClose={() => {
        if (!disabled) goBack();
      }}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{ flex: 1, justifyContent: "flex-end" }}
      >
        <Pressable
          accessibilityRole="button"
          accessible={!back}
          accessibilityLabel={t("mobile.dismissSheet")}
          disabled={disabled}
          onPress={back?.onPress ?? onClose}
          style={{
            position: "absolute",
            inset: 0,
            backgroundColor: colors.scrim,
          }}
        />
        <View
          testID="bottom-sheet"
          accessibilityViewIsModal
          onAccessibilityEscape={disabled ? undefined : goBack}
          style={{
            position: anchored ? "absolute" : undefined,
            left,
            bottom: anchored ? 0 : undefined,
            width: panelWidth ?? "100%",
            maxWidth: wide && !anchored ? 560 : undefined,
            alignSelf: "center",
            marginBottom: anchored ? 0 : wide ? Math.max(insets.bottom, 24) : 0,
            borderBottomLeftRadius: wide && !anchored ? 26 : 0,
            borderBottomRightRadius: wide && !anchored ? 26 : 0,
            maxHeight: "75%",
            height: stack ? "75%" : undefined,
            // Page background, so ListGroup cards and fields stand out the same way they do on screens.
            backgroundColor: colors.background,
            borderTopLeftRadius: 26,
            borderTopRightRadius: 26,
            borderWidth: 1,
            borderColor: colors.border,
            paddingBottom: Math.max(insets.bottom, 12),
            overflow: "hidden",
          }}
        >
          {navigation ? (
            <View style={{
              paddingHorizontal: space.md, paddingTop: space.sm,
              flexDirection: "row", alignItems: "center", justifyContent: "space-between",
              flexWrap: "wrap",
            }}>
              <View style={{ flex: 1, alignItems: "flex-start" }}>
                {step
                  ? <IconButton outlined icon={ChevronLeft} label={step.backLabel} onPress={step.onBack} />
                  : back ? <IconButton outlined icon={ChevronLeft} label={back.label} onPress={back.onPress} />
                    : closeButton}
              </View>
              {!separateTitle && (
                <Text ref={heading} accessibilityRole="header" style={[styles.title, {
                  textAlign: "center", maxWidth: step ? "45%" : navigation.action ? "36%" : "65%",
                }]}>{step?.title ?? title}</Text>
              )}
              <View style={[{ flex: 1 }, !!navigation.action && { flexDirection: "row", justifyContent: "flex-end" }]}>
                {step?.action ?? navigation.action}
              </View>
            </View>
          ) : stack || (
            <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: back ? space.sm : 20, paddingRight: space.sm, paddingTop: space.sm }}>
              {back && <IconButton icon={ChevronLeft} label={back.label} onPress={back.onPress} disabled={disabled} />}
              <Text ref={heading} accessibilityRole="header" style={[styles.title, { flex: 1 }]}>{title}</Text>
              {!back && closeButton}
            </View>
          )}
          {step && (
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: space.lg, gap: space.md }}>
              {separateTitle && <Text ref={heading} accessibilityRole="header" style={styles.title}>{step.title}</Text>}
              {step.content}
            </ScrollView>
          )}
          {stack ? (
            <View style={{ position: "absolute", top: 0, right: 0, paddingTop: 8, paddingRight: 8, backgroundColor: colors.background }}>
              {closeButton}
            </View>
          ) : scroll === true ? (
            <ScrollView
              keyboardShouldPersistTaps="handled"
              style={step && { display: "none" }}
              keyboardDismissMode="on-drag"
              contentContainerStyle={{ padding: 16, gap: 8 }}
            >
              {!step && separateTitle && <Text ref={heading} accessibilityRole="header" style={styles.title}>{title}</Text>}
              {children}
            </ScrollView>
          ) : (
            <View
              style={{
                display: step ? "none" : "flex",
                flexShrink: 1,
                paddingHorizontal: scroll === "pages" ? 0 : 16,
                paddingBottom: scroll === "pages" ? 0 : 12,
                gap: 8,
              }}
            >
              {!step && separateTitle && (
                <Text ref={heading} accessibilityRole="header" style={[styles.title, { paddingHorizontal: space.lg }]}>{title}</Text>
              )}
              {children}
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function ChoiceRow({
  title,
  subtitle,
  selected,
  onPress,
  disabled = false,
  icon: Icon,
}: {
  title: string;
  subtitle?: string;
  selected?: boolean;
  onPress: () => void;
  disabled?: boolean;
  icon?: LucideIcon;
}) {
  useLocale();
  return (
    <Pressable
      accessibilityRole={selected === undefined ? "button" : "radio"}
      accessibilityState={{ checked: selected, disabled }}
      aria-checked={selected}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 52,
        borderRadius: 12,
        padding: 12,
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        backgroundColor: selected || pressed ? colors.selected : "transparent",
        opacity: disabled ? 0.4 : 1,
      })}
    >
      {Icon && <Icon size={20} color={colors.muted} />}
      <View style={{ flex: 1 }}>
        <Text style={styles.text}>{title}</Text>
        {subtitle ? <Text style={styles.muted}>{subtitle}</Text> : null}
      </View>
      {selected === undefined ? (
        <ChevronRight size={17} color={colors.muted} />
      ) : selected ? (
        <Check size={18} color={colors.accent} />
      ) : null}
    </Pressable>
  );
}
