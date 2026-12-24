/** ComfyC 색 테마예요. 색은 아래 팔레트에만 적고, 화면 각 부분의 색은 거기서 골라 써요. */
interface Palette {
  type: "dark" | "light";
  editor: string; side: string; raised: string; line: string; border: string;
  text: string; muted: string; faint: string;
  accent: string; onAccent: string; select: string;
  red: string; yellow: string; green: string; blue: string; purple: string; cyan: string;
  code: {
    keyword: string; type: string; func: string; string: string; number: string; comment: string;
    macro: string; member: string; param: string; namespace: string; constant: string; operator: string; escape: string;
  };
}

const PALETTES: Record<string, Palette> = {
  "ComfyC Dark": {
    type: "dark",
    editor: "#171C1B", side: "#121716", raised: "#1E2523", line: "#1E2523", border: "#29322F",
    text: "#D3DBD7", muted: "#93A19B", faint: "#5F6D67",
    accent: "#5CC8A1", onAccent: "#0C1A15", select: "#2B5548",
    red: "#F2857A", yellow: "#E8C06A", green: "#7CCB8B", blue: "#7DB4EC", purple: "#CFA2E6", cyan: "#69C6D6",
    code: {
      keyword: "#F2937F", type: "#69C6D6", func: "#EBCB82", string: "#A5D08C", number: "#D3A6E8", comment: "#74857E",
      macro: "#E9A15F", member: "#A9C7EE", param: "#E3D9C6", namespace: "#8FB8B0", constant: "#D3A6E8", operator: "#A9B7B1", escape: "#6FD3B0",
    },
  },
  "ComfyC Midnight": {
    type: "dark",
    editor: "#0B0D10", side: "#07090B", raised: "#14181D", line: "#12161A", border: "#20262D",
    text: "#D9DEE5", muted: "#929CA9", faint: "#5C6672",
    accent: "#6FA8F5", onAccent: "#07111F", select: "#22416B",
    red: "#F47C7C", yellow: "#EBC26B", green: "#7FD08F", blue: "#6FA8F5", purple: "#C8A3F0", cyan: "#62C9DD",
    code: {
      keyword: "#8CB6F8", type: "#62D0C4", func: "#F0D28A", string: "#F0A58C", number: "#B9DB8E", comment: "#707C8A",
      macro: "#DDA0E0", member: "#B7CCE8", param: "#E2E0D5", namespace: "#8FA9BF", constant: "#B9DB8E", operator: "#A8B3C0", escape: "#F2C879",
    },
  },
  "ComfyC Light": {
    type: "light",
    editor: "#FCFDFC", side: "#F1F5F3", raised: "#FFFFFF", line: "#F0F5F2", border: "#D5DEDA",
    text: "#23302B", muted: "#56665F", faint: "#8A9992",
    accent: "#14795A", onAccent: "#FFFFFF", select: "#BFE3D5",
    red: "#BC3327", yellow: "#8F6200", green: "#23783A", blue: "#1F63A8", purple: "#8038A3", cyan: "#0B7285",
    code: {
      keyword: "#B23A26", type: "#0B7285", func: "#7D5700", string: "#2F7330", number: "#8038A3", comment: "#667770",
      macro: "#A34F00", member: "#24588F", param: "#5A4A2A", namespace: "#3E6F66", constant: "#8038A3", operator: "#4C5C55", escape: "#0E7A5B",
    },
  },
};

const all = (color: string, ...keys: string[]) => Object.fromEntries(keys.map((k) => [k, color]));

function colors(p: Palette) {
  const dark = p.type === "dark";
  const hover = dark ? "#FFFFFF12" : "#0000000D";
  return {
    ...all(p.text,
      "foreground", "icon.foreground", "editor.foreground", "sideBar.foreground", "sideBarSectionHeader.foreground", "sideBarTitle.foreground", "activityBar.foreground",
      "tab.activeForeground", "tab.hoverForeground", "panelTitle.activeForeground", "menu.foreground", "menu.selectionForeground", "menubar.selectionForeground",
      "commandCenter.foreground", "commandCenter.activeForeground", "input.foreground", "dropdown.foreground", "checkbox.foreground", "inputOption.activeForeground",
      "inputValidation.infoForeground", "inputValidation.warningForeground", "inputValidation.errorForeground", "list.activeSelectionForeground", "list.focusForeground",
      "list.inactiveSelectionForeground", "list.hoverForeground", "editorWidget.foreground", "editorSuggestWidget.foreground", "editorSuggestWidget.selectedForeground", "editorHoverWidget.foreground",
      "quickInput.foreground", "quickInputList.focusForeground", "notifications.foreground", "notificationCenterHeader.foreground", "breadcrumb.focusForeground", "breadcrumb.activeSelectionForeground",
      "peekViewTitleLabel.foreground", "peekViewResult.fileForeground", "peekViewResult.selectionForeground", "terminal.foreground", "terminalCursor.foreground", "editorLineNumber.activeForeground",
      "button.secondaryForeground", "settings.headerForeground", "keybindingLabel.foreground", "charts.foreground"),
    ...all(p.muted,
      "descriptionForeground", "activityBar.inactiveForeground", "tab.inactiveForeground", "tab.unfocusedActiveForeground", "panelTitle.inactiveForeground", "statusBar.foreground",
      "statusBar.noFolderForeground", "titleBar.activeForeground", "breadcrumb.foreground", "peekViewTitleDescription.foreground", "peekViewResult.lineForeground", "editorCodeLens.foreground"),
    ...all(p.faint,
      "disabledForeground", "input.placeholderForeground", "tab.unfocusedInactiveForeground", "titleBar.inactiveForeground", "editorLineNumber.foreground", "editor.placeholder.foreground",
      "gitDecoration.ignoredResourceForeground", "editorGhostText.foreground"),
    ...all(p.editor,
      "editor.background", "editorGutter.background", "tab.activeBackground", "tab.unfocusedActiveBackground", "tab.activeBorder", "breadcrumb.background", "editorStickyScroll.background", "terminalCursor.background"),
    ...all(p.side,
      "sideBar.background", "sideBarSectionHeader.background", "activityBar.background", "titleBar.activeBackground", "titleBar.inactiveBackground", "statusBar.background", "statusBar.inactiveBackground",
      "statusBar.noFolderBackground", "panel.background", "terminal.background", "tab.inactiveBackground", "tab.unfocusedInactiveBackground", "editorGroupHeader.tabsBackground", "commandCenter.background",
      "peekViewResult.background", "peekViewEditor.background", "surface.background"),
    ...all(p.raised,
      "editorWidget.background", "editorSuggestWidget.background", "editorHoverWidget.background", "menu.background", "quickInput.background", "quickInputTitle.background", "notifications.background",
      "notificationCenterHeader.background", "breadcrumbPicker.background", "dropdown.background", "dropdown.listBackground", "input.background", "checkbox.background", "peekViewTitle.background",
      "editorStickyScrollHover.background", "textCodeBlock.background", "textBlockQuote.background", "textPreformat.background", "debugToolBar.background"),
    ...all(p.border,
      "sideBar.border", "sideBarSectionHeader.border", "activityBar.border", "titleBar.border", "statusBar.border", "panel.border", "panelSection.border", "panelSectionHeader.border", "tab.border",
      "tab.lastPinnedBorder", "editorGroup.border", "editorGroupHeader.tabsBorder", "editorWidget.border", "editorSuggestWidget.border", "editorHoverWidget.border", "widget.border", "menu.border",
      "menu.separatorBackground", "input.border", "dropdown.border", "checkbox.border", "commandCenter.border", "notifications.border", "notificationToast.border", "notificationCenter.border",
      "pickerGroup.border", "terminal.border", "editorStickyScroll.border", "textBlockQuote.border", "textSeparator.foreground", "button.secondaryBorder", "debugToolBar.border",
      "surface.border", "settings.headerBorder", "keybindingLabel.border", "keybindingLabel.bottomBorder"),
    ...all(p.accent,
      "button.background", "button.border", "badge.background", "activityBarBadge.background", "activityBar.activeBorder", "tab.activeBorderTop", "panelTitle.activeBorder", "progressBar.background",
      "textLink.foreground", "textLink.activeForeground", "editorLink.activeForeground", "notificationLink.foreground", "list.highlightForeground", "editorSuggestWidget.highlightForeground",
      "editorSuggestWidget.focusHighlightForeground", "editorCursor.foreground", "pickerGroup.foreground", "peekView.border", "menu.selectionBorder", "statusBarItem.prominentBackground",
      "statusBar.debuggingBackground", "extensionButton.prominentBackground", "inputOption.activeBorder", "notificationsInfoIcon.foreground", "editorInfo.foreground", "terminalCommandDecoration.successBackground"),
    ...all(p.accent + "B0", "focusBorder", "list.focusOutline", "editorSuggestWidget.focusOutline", "statusBar.focusBorder", "statusBarItem.focusBorder", "activityBar.activeFocusBorder"),
    ...all(p.accent + "E0", "button.hoverBackground", "statusBarItem.prominentHoverBackground"),
    ...all(p.onAccent, "button.foreground", "badge.foreground", "activityBarBadge.foreground", "statusBar.debuggingForeground", "statusBarItem.prominentForeground"),
    ...all(p.accent + "2B", "list.activeSelectionBackground", "list.focusBackground", "menu.selectionBackground", "quickInputList.focusBackground", "editorSuggestWidget.selectedBackground",
      "peekViewResult.selectionBackground", "inputOption.activeBackground", "list.dropBackground", "activityBar.activeBackground"),
    ...all(p.accent + "38", "editorBracketMatch.background", "peekViewEditor.matchHighlightBackground", "peekViewResult.matchHighlightBackground"),
    ...all(hover, "list.hoverBackground", "list.inactiveSelectionBackground", "menubar.selectionBackground", "toolbar.hoverBackground", "commandCenter.activeBackground", "statusBarItem.hoverBackground",
      "editor.rangeHighlightBackground", "editor.findRangeHighlightBackground", "button.secondaryBackground", "keybindingLabel.background", "tab.hoverBackground"),
    ...all(p.faint + "55", "editorIndentGuide.background1", "editorWhitespace.foreground", "scrollbarSlider.background", "minimapSlider.background"),
    ...all(p.faint + "88", "editorIndentGuide.activeBackground1", "scrollbarSlider.hoverBackground", "scrollbarSlider.activeBackground", "minimapSlider.hoverBackground", "minimapSlider.activeBackground"),
    ...all(p.select, "editor.selectionBackground", "terminal.selectionBackground"),
    ...all(p.select + "80", "editor.inactiveSelectionBackground", "editor.selectionHighlightBackground", "editor.wordHighlightBackground", "editor.wordHighlightStrongBackground"),
    ...all(p.yellow + "55", "editor.findMatchBackground"),
    ...all(p.yellow + "2E", "editor.findMatchHighlightBackground"),
    ...all(p.red, "errorForeground", "editorError.foreground", "list.errorForeground", "notificationsErrorIcon.foreground", "editorOverviewRuler.errorForeground", "problemsErrorIcon.foreground",
      "gitDecoration.deletedResourceForeground", "gitDecoration.conflictingResourceForeground", "editorGutter.deletedBackground", "inputValidation.errorBorder", "debugIcon.stopForeground",
      "debugIcon.breakpointForeground", "terminalCommandDecoration.errorBackground", "charts.red"),
    ...all(p.yellow, "editorWarning.foreground", "list.warningForeground", "notificationsWarningIcon.foreground", "editorOverviewRuler.warningForeground", "problemsWarningIcon.foreground",
      "gitDecoration.modifiedResourceForeground", "gitDecoration.stageModifiedResourceForeground", "editorGutter.modifiedBackground", "inputValidation.warningBorder", "charts.yellow",
      "debugIcon.breakpointCurrentStackframeForeground"),
    ...all(p.green, "gitDecoration.addedResourceForeground", "gitDecoration.untrackedResourceForeground", "editorGutter.addedBackground", "debugIcon.startForeground", "debugIcon.restartForeground", "charts.green"),
    ...all(p.blue, "gitDecoration.renamedResourceForeground", "debugIcon.continueForeground", "debugIcon.pauseForeground", "debugIcon.stepOverForeground", "debugIcon.stepIntoForeground",
      "debugIcon.stepOutForeground", "charts.blue"),
    ...all(p.raised, "inputValidation.errorBackground", "inputValidation.warningBackground", "inputValidation.infoBackground"),
    "inputValidation.infoBorder": p.accent,
    "editor.lineHighlightBackground": p.line,
    ...all("#00000000", "editorBracketMatch.border", "editorOverviewRuler.border", "terminalOverviewRuler.border", "scrollbar.shadow"),
    "editor.stackFrameHighlightBackground": p.yellow + "33",
    "editor.focusedStackFrameHighlightBackground": p.green + "33",
    "diffEditor.insertedLineBackground": p.green + "1F",
    "diffEditor.insertedTextBackground": p.green + "33",
    "diffEditor.removedLineBackground": p.red + "1F",
    "diffEditor.removedTextBackground": p.red + "33",
    "charts.purple": p.purple,
    "debugTokenExpression.name": p.code.member, "debugTokenExpression.string": p.code.string, "debugTokenExpression.number": p.code.number,
    "debugTokenExpression.boolean": p.code.constant, "debugTokenExpression.value": p.text, "debugTokenExpression.type": p.code.type, "debugTokenExpression.error": p.red,
    // 괄호는 짝이 보이게 세 가지 색을 돌려 써요.
    "editorBracketHighlight.foreground1": p.code.func, "editorBracketHighlight.foreground2": p.purple, "editorBracketHighlight.foreground3": p.cyan,
    "editorBracketHighlight.unexpectedBracket.foreground": p.red,
    ...symbols(p), ...terminal(p, dark),
  };
}

/** 자동 완성 목록과 개요의 기호 색이에요. 코드 색과 같게 맞춰요. */
const symbols = ({ code }: Palette) => ({
  ...all(code.func, "symbolIcon.functionForeground", "symbolIcon.methodForeground", "symbolIcon.constructorForeground"),
  ...all(code.type, "symbolIcon.classForeground", "symbolIcon.structForeground", "symbolIcon.interfaceForeground", "symbolIcon.enumeratorForeground", "symbolIcon.typeParameterForeground"),
  ...all(code.member, "symbolIcon.fieldForeground", "symbolIcon.propertyForeground", "symbolIcon.variableForeground"),
  ...all(code.constant, "symbolIcon.constantForeground", "symbolIcon.enumeratorMemberForeground"),
  ...all(code.keyword, "symbolIcon.keywordForeground"),
  ...all(code.namespace, "symbolIcon.namespaceForeground", "symbolIcon.moduleForeground"),
  ...all(code.string, "symbolIcon.snippetForeground"),
});

const terminal = (p: Palette, dark: boolean) => {
  const base: Record<string, string> = {
    Black: dark ? p.raised : p.text, Red: p.red, Green: p.green, Yellow: p.yellow, Blue: p.blue, Magenta: p.purple, Cyan: p.cyan, White: dark ? p.text : p.muted,
  };
  return Object.fromEntries(Object.entries(base).flatMap(([name, color]) => [
    [`terminal.ansi${name}`, color],
    [`terminal.ansiBright${name}`, name === "Black" ? p.faint : name === "White" ? (dark ? "#FFFFFF" : p.text) : color],
  ]));
};

/** 문법 규칙이 붙인 이름(scope)마다 색을 정해요. */
const tokenColors = ({ code, text, accent, red, green }: Palette) => {
  const rule = (scope: string, foreground: string, fontStyle?: string) => ({ scope: scope.split(" | "), settings: { foreground, ...(fontStyle !== undefined && { fontStyle }) } });
  return [
    { settings: { foreground: text } },
    rule("comment", code.comment, "italic"),
    rule("string", code.string),
    rule("constant.character.escape | constant.other.placeholder", code.escape),
    rule("constant.numeric", code.number),
    rule("constant.language | variable.language", code.constant),
    rule("keyword | storage", code.keyword),
    rule("keyword.operator | punctuation", code.operator),
    rule("keyword.operator.word", code.keyword),
    rule("storage.type.builtin | entity.name.type | support.type", code.type),
    rule("entity.name.function | support.function", code.func),
    rule("entity.name.namespace", code.namespace),
    rule("entity.name.function.preprocessor | keyword.preprocessor | meta.attribute", code.macro),
    rule("variable.member | support.type.property-name | variable.other", code.member),
    rule("variable.parameter", code.param),
    rule("markup.heading", code.keyword, "bold"),
    rule("markup.bold", text, "bold"),
    rule("markup.italic", text, "italic"),
    rule("markup.inline.raw", code.string),
    rule("markup.underline.link", accent, "underline"),
    rule("markup.inserted", green),
    rule("markup.deleted | invalid", red),
  ];
};

/** clangd가 뜻을 분석해서 알려주는 종류예요. 문법 규칙보다 정확해서 먼저 쓰여요. */
const semanticTokenColors = ({ code, text }: Palette) => ({
  variable: text,
  "variable.globalScope": code.member,
  "variable.readonly": code.constant,
  parameter: code.param,
  property: code.member,
  function: code.func,
  method: code.func,
  class: code.type,
  struct: code.type,
  enum: code.type,
  interface: code.type,
  type: code.type,
  concept: code.type,
  typeParameter: { foreground: code.type, italic: true },
  enumMember: code.constant,
  namespace: code.namespace,
  macro: code.macro,
  comment: { foreground: code.comment, italic: true },
  "*.deprecated": { strikethrough: true },
});

export const themes = Object.entries(PALETTES).map(([name, palette]) => ({
  name,
  type: palette.type,
  json: { name, type: palette.type, semanticHighlighting: true, colors: colors(palette), tokenColors: tokenColors(palette), semanticTokenColors: semanticTokenColors(palette) },
}));
