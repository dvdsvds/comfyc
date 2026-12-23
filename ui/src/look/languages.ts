/** 코드 색칠 규칙(TextMate 문법)과 괄호, 주석, 들여쓰기 규칙이에요. */
type Rule = Record<string, unknown>;
const m = (name: string, match: string, captures?: Record<number, string>): Rule => ({
  name: name || undefined, match, captures: captures && Object.fromEntries(Object.entries(captures).map(([i, n]) => [i, { name: n }])),
});
const words = (list: string) => `\\b(?:${list.trim().split(/\s+/).join("|")})\\b`;
const use = (...names: string[]): Rule[] => names.map((n) => ({ include: `#${n}` }));

// ---------- C, C++ ----------

const C_KEYWORDS = "if else for while do switch case default break continue return goto";
const C_STORAGE = "const volatile static extern register inline typedef struct union enum restrict auto _Atomic _Alignas _Noreturn _Static_assert _Thread_local";
const CPP_STORAGE = "class namespace template typename using public private protected virtual override final explicit friend mutable constexpr consteval constinit thread_local noexcept concept requires export import module operator decltype static_assert alignas";
const CPP_WORDS = "new delete sizeof alignof typeid static_cast dynamic_cast const_cast reinterpret_cast and or not xor bitand bitor compl and_eq or_eq xor_eq not_eq";
const BUILTIN = "void bool char short int long float double signed unsigned wchar_t char8_t char16_t char32_t _Bool _Complex";
const LIBRARY = "size_t ssize_t ptrdiff_t nullptr_t FILE u?int(?:_fast|_least)?(?:8|16|32|64)_t u?int(?:ptr|max)_t";
const CPP_LIBRARY = "string string_view vector array map set unordered_map unordered_set multimap multiset pair tuple optional variant any deque list queue stack priority_queue span bitset unique_ptr shared_ptr weak_ptr function thread mutex ostream istream iostream fstream ifstream ofstream stringstream";

function cFamily(cpp: boolean) {
  const escape = m("constant.character.escape", String.raw`\\(?:[abefnrtv'"?\\]|[0-7]{1,3}|x[0-9A-Fa-f]+|u[0-9A-Fa-f]{4}|U[0-9A-Fa-f]{8})`);
  const placeholder = m("constant.other.placeholder", String.raw`%(?:%|[-+ #0]*(?:\d+|\*)?(?:\.(?:\d+|\*))?(?:hh|h|ll|l|j|z|t|L)?[diouxXeEfFgGaAcspn])`);
  const string = { name: "string.quoted.double", begin: String.raw`(?:u8|u|U|L)?"`, end: String.raw`"|$(?<!\\)`, patterns: [escape, placeholder] };
  return {
    scopeName: cpp ? "source.cpp" : "source.c",
    patterns: use("all"),
    repository: {
      all: { patterns: use("comments", "preprocessor", "strings", "numbers", ...(cpp ? ["attributes"] : []), "declarations", "keywords", "types", "calls", "members", "operators") },
      comments: {
        patterns: [
          { name: "comment.block", begin: String.raw`/\*`, end: String.raw`\*/` },
          { name: "comment.line.double-slash", begin: "//", end: String.raw`$(?<!\\)` },
        ],
      },
      preprocessor: {
        patterns: [
          m("", String.raw`^\s*(#\s*(?:include|include_next|import|embed))\b\s*(<[^>]*>?|"[^"]*"?)?`, { 1: "keyword.preprocessor", 2: "string.quoted.include" }),
          m("", String.raw`^\s*(#\s*(?:define|undef|ifdef|ifndef|elifdef|elifndef))\b\s*([A-Za-z_]\w*)?`, { 1: "keyword.preprocessor", 2: "entity.name.function.preprocessor" }),
          m("", String.raw`^\s*(#\s*(?:error|warning))\b\s*(.*)$`, { 1: "keyword.preprocessor", 2: "string.unquoted" }),
          m("", String.raw`^\s*(#\s*(?:pragma|if|elif|else|endif|line)?)\b`, { 1: "keyword.preprocessor" }),
          m("keyword.preprocessor", String.raw`\bdefined\b|\b__has_include\b`),
          m("entity.name.function.preprocessor", String.raw`\b[A-Z][A-Z0-9]*_[A-Z0-9_]*\b|\b__\w+__\b`),
        ],
      },
      strings: {
        patterns: [
          ...(cpp ? [{ name: "string.quoted.other.raw", begin: String.raw`(?:u8|u|U|L)?R"([^()\\\s]{0,16})\(`, end: String.raw`\)\1"` }] : []),
          string,
          { name: "string.quoted.single", begin: String.raw`(?<![0-9A-Fa-f])(?:u8|u|U|L)?'`, end: String.raw`'|$`, patterns: [escape] },
        ],
      },
      numbers: { patterns: [m("constant.numeric", String.raw`(?<![\w.])(?:0[xX][0-9A-Fa-f'.]+(?:[pP][+-]?\d+)?|0[bB][01']+|(?:\d[\d']*\.?[\d']*|\.\d[\d']*)(?:[eE][+-]?\d+)?)\w*`)] },
      attributes: { patterns: [{ name: "meta.attribute", begin: String.raw`\[\[`, end: String.raw`\]\]`, patterns: use("strings") }] },
      declarations: {
        patterns: [
          m("", String.raw`\b(enum\s+(?:class|struct)|class|struct|union|enum|concept|typename)\s+([A-Za-z_]\w*)`, { 1: "storage.type", 2: "entity.name.type" }),
          ...(cpp ? [
            m("", String.raw`\b(using\s+namespace|namespace)\s+([A-Za-z_][\w:]*)`, { 1: "storage.type", 2: "entity.name.namespace" }),
            m("", String.raw`\b(using)\s+([A-Za-z_]\w*)(?=\s*=)`, { 1: "storage.type", 2: "entity.name.type" }),
            m("entity.name.namespace", String.raw`\b[A-Za-z_]\w*(?=\s*::)`),
          ] : []),
        ],
      },
      keywords: {
        patterns: [
          m("keyword.control", words(C_KEYWORDS + (cpp ? " try catch throw co_await co_return co_yield" : ""))),
          m("keyword.operator.word", words(cpp ? CPP_WORDS : "sizeof _Alignof _Generic")),
          m("constant.language", words(cpp ? "true false nullptr NULL" : "true false NULL nullptr")),
          ...(cpp ? [m("variable.language", String.raw`\bthis\b`)] : []),
          m("storage.modifier", words(C_STORAGE + (cpp ? ` ${CPP_STORAGE}` : ""))),
        ],
      },
      types: {
        patterns: [
          m("storage.type.builtin", words(BUILTIN)),
          m("support.type", words(LIBRARY)),
          ...(cpp ? [m("support.type", String.raw`${words(CPP_LIBRARY)}(?=\s*(?:<|&|\*|\s[A-Za-z_]|\{|\(|>|,|::))`)] : []),
        ],
      },
      calls: { patterns: [m("entity.name.function", String.raw`~?\b[A-Za-z_]\w*(?=\s*\()`)] },
      members: { patterns: [m("", String.raw`(\.|->)\s*([A-Za-z_]\w*)`, { 1: "keyword.operator", 2: "variable.member" })] },
      operators: { patterns: [m("keyword.operator", String.raw`->\*?|\+\+|--|<=>|<<=?|>>=?|[-+*/%&|^!=<>]=?|&&|\|\||[~?:.]`), m("punctuation", "[;,]")] },
    },
  };
}

// ---------- CMake, JSON, Markdown, CSS ----------

const cmake = {
  scopeName: "source.cmake",
  patterns: [
    { name: "comment.block", begin: String.raw`#\[(=*)\[`, end: String.raw`\]\1\]` },
    m("comment.line", "#.*$"),
    { name: "string.quoted.double", begin: '"', end: '"', patterns: [m("constant.character.escape", String.raw`\\.`), { include: "#variable" }] },
    { include: "#variable" },
    m("keyword.control", String.raw`(?i)\b(?:if|elseif|else|endif|foreach|endforeach|while|endwhile|function|endfunction|macro|endmacro|return|break|continue)\b(?=\s*\()`),
    m("entity.name.function", String.raw`\b[A-Za-z_]\w*(?=\s*\()`),
    m("constant.language", words("ON OFF TRUE FALSE YES NO")),
    m("keyword.operator.word", words("NOT AND OR DEFINED EXISTS STREQUAL MATCHES EQUAL LESS GREATER VERSION_LESS VERSION_GREATER VERSION_GREATER_EQUAL")),
    m("storage.modifier", String.raw`\b[A-Z][A-Z0-9_]{2,}\b`),
    m("constant.numeric", String.raw`\b\d+(?:\.\d+)*\b`),
  ],
  repository: { variable: m("variable.other", String.raw`\$(?:ENV|CACHE)?\{[^}]*\}|\$<[^>]*>`) },
};

const json = {
  scopeName: "source.json",
  patterns: [
    { name: "comment.block", begin: String.raw`/\*`, end: String.raw`\*/` },
    m("comment.line", "//.*$"),
    m("support.type.property-name", String.raw`"(?:[^"\\]|\\.)*"(?=\s*:)`),
    { name: "string.quoted.double", begin: '"', end: '"|$', patterns: [m("constant.character.escape", String.raw`\\(?:["\\/bfnrt]|u[0-9A-Fa-f]{4})`)] },
    m("constant.numeric", String.raw`-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b`),
    m("constant.language", words("true false null")),
    m("punctuation", "[,:]"),
  ],
};

const markdown = {
  scopeName: "text.html.markdown",
  patterns: [
    { name: "markup.fenced_code", begin: String.raw`^\s*(\x60{3,}|~{3,})\s*(?:cpp|c\+\+|cc|h|hpp)\b.*$`, end: String.raw`^\s*\1\s*$`, beginCaptures: { 0: { name: "comment" } }, endCaptures: { 0: { name: "comment" } }, patterns: [{ include: "source.cpp" }] },
    { name: "markup.fenced_code", begin: String.raw`^\s*(\x60{3,}|~{3,})\s*c\b.*$`, end: String.raw`^\s*\1\s*$`, beginCaptures: { 0: { name: "comment" } }, endCaptures: { 0: { name: "comment" } }, patterns: [{ include: "source.c" }] },
    { name: "markup.inline.raw", begin: String.raw`^\s*(\x60{3,}|~{3,}).*$`, end: String.raw`^\s*\1\s*$` },
    m("markup.heading", String.raw`^#{1,6}\s.*$`),
    m("comment", "^>.*$"),
    m("", String.raw`^\s*([-*+]|\d+\.)\s`, { 1: "keyword.operator.word" }),
    m("markup.inline.raw", String.raw`\x60[^\x60]+\x60`),
    m("markup.bold", String.raw`\*\*[^*]+\*\*|__[^_]+__`),
    m("markup.italic", String.raw`(?<![\w*])\*[^*\s][^*]*\*|(?<!\w)_[^_\s][^_]*_(?!\w)`),
    m("", String.raw`!?\[([^\]]*)\]\(([^)]*)\)`, { 1: "string", 2: "markup.underline.link" }),
    m("markup.underline.link", String.raw`https?://[^\s)>]+`),
  ],
};

const css = {
  scopeName: "source.css",
  patterns: [
    { name: "comment.block", begin: String.raw`/\*`, end: String.raw`\*/` },
    m("keyword.control", String.raw`@[\w-]+`),
    { begin: String.raw`\{`, end: String.raw`\}`, patterns: [
      { name: "comment.block", begin: String.raw`/\*`, end: String.raw`\*/` },
      m("", String.raw`([\w-]+)\s*(?=:)`, { 1: "support.type.property-name" }),
      m("string", String.raw`"[^"]*"|'[^']*'`),
      m("constant.numeric", String.raw`#[0-9A-Fa-f]{3,8}\b|-?\b\d*\.?\d+(?:[a-z]+|%)?`),
      m("entity.name.function", String.raw`[\w-]+(?=\()`),
      { include: "$self" },
    ] },
    m("entity.name.type", String.raw`[.#]?[A-Za-z_][\w-]*`),
    m("keyword.operator", String.raw`::?[\w-]+`),
  ],
};

const c = cFamily(false), cpp = cFamily(true);

const pairs = [["{", "}"], ["[", "]"], ["(", ")"]];
const bracketRules = (comments: Rule, quotes = ['"']) => ({
  comments,
  brackets: pairs,
  autoClosingPairs: [...pairs.map(([open, close]) => ({ open, close })), ...quotes.map((q) => ({ open: q, close: q, notIn: ["string", "comment"] }))],
  surroundingPairs: [...pairs, ...quotes.map((q) => [q, q])],
});
const cRules = {
  ...bracketRules({ lineComment: "//", blockComment: ["/*", "*/"] }, ['"', "'"]),
  folding: { markers: { start: String.raw`^\s*#pragma\s+region\b`, end: String.raw`^\s*#pragma\s+endregion\b` } },
  onEnterRules: [
    { beforeText: String.raw`^\s*/\*\*(?!/)([^*]|\*(?!/))*$`, afterText: String.raw`^\s*\*/$`, action: { indent: "indentOutdent", appendText: " * " } },
    { beforeText: String.raw`^\s*/\*\*(?!/)([^*]|\*(?!/))*$`, action: { indent: "none", appendText: " * " } },
    { beforeText: String.raw`^\s*\*( ([^*]|\*(?!/))*)?$`, previousLineText: String.raw`(?=^(\s*(/\*\*|\*)).*)(?=(?!(\s*\*/)))`, action: { indent: "none", appendText: "* " } },
    // if (...) 처럼 중괄호 없이 끝난 줄 다음은 한 칸만 들여써요.
    { beforeText: String.raw`^\s*(?:(?:else\s+)?if|for|while)\s*\(.*\)\s*$`, action: { indent: "indent" } },
    { beforeText: String.raw`^\s*else\s*$`, action: { indent: "indent" } },
  ],
};

const snippet = (prefix: string, description: string, ...body: string[]) => [description, { prefix, description, body }] as const;
const shared = [
  snippet("for", "for 반복문", "for (int ${1:i} = 0; $1 < ${2:n}; ++$1) {", "\t$0", "}"),
  snippet("while", "while 반복문", "while (${1:조건}) {", "\t$0", "}"),
  snippet("if", "if 조건문", "if (${1:조건}) {", "\t$0", "}"),
  snippet("switch", "switch 조건문", "switch (${1:값}) {", "case ${2:1}:", "\t$0", "\tbreak;", "default:", "\tbreak;", "}"),
];

export const languages: { id: string; aliases: string[]; extensions: string[]; filenames?: string[]; rules: object; grammar: { scopeName: string }; snippets?: object }[] = [
  {
    id: "c", aliases: ["C"], extensions: [".c", ".i"], rules: cRules, grammar: c,
    snippets: Object.fromEntries([...shared, snippet("main", "main 함수", "#include <stdio.h>", "", "int main(void) {", "\t$0", "\treturn 0;", "}"), snippet("struct", "구조체", "typedef struct {", "\t$0", "} ${1:이름};")]),
  },
  {
    id: "cpp", aliases: ["C++"], extensions: [".cpp", ".cc", ".cxx", ".c++", ".cppm", ".ccm", ".cxxm", ".ixx", ".mpp", ".ii", ".ino", ".h", ".hpp", ".hh", ".hxx", ".h++", ".inl", ".ipp", ".tpp", ".txx", ".h.in", ".hpp.in"],
    rules: cRules, grammar: cpp,
    snippets: Object.fromEntries([
      ...shared,
      snippet("main", "main 함수", "#include <iostream>", "", "int main() {", "\t$0", "\treturn 0;", "}"),
      snippet("foreach", "범위 기반 for 반복문", "for (const auto& ${1:item} : ${2:items}) {", "\t$0", "}"),
      snippet("class", "클래스", "class ${1:Name} {", "public:", "\t$1();", "", "private:", "\t$0", "};"),
      snippet("try", "예외 처리", "try {", "\t$0", "} catch (const std::exception& e) {", "\tstd::cerr << e.what() << '\\n';", "}"),
    ]),
  },
  { id: "cmake", aliases: ["CMake"], extensions: [".cmake"], filenames: ["CMakeLists.txt"], rules: bracketRules({ lineComment: "#", blockComment: ["#[[", "]]"] }), grammar: cmake },
  { id: "json", aliases: ["JSON"], extensions: [".json", ".webmanifest"], rules: bracketRules({ lineComment: "//", blockComment: ["/*", "*/"] }), grammar: json },
  { id: "jsonc", aliases: ["JSON with Comments"], extensions: [".jsonc", ".code-snippets", ".code-workspace"], filenames: ["settings.json", "keybindings.json", "launch.json", "tasks.json", "c_cpp_properties.json"], rules: bracketRules({ lineComment: "//", blockComment: ["/*", "*/"] }), grammar: { ...json, scopeName: "source.json.comments" } },
  { id: "markdown", aliases: ["Markdown"], extensions: [".md", ".markdown"], rules: bracketRules({ blockComment: ["<!--", "-->"] }, []), grammar: markdown },
  { id: "css", aliases: ["CSS"], extensions: [".css"], rules: bracketRules({ blockComment: ["/*", "*/"] }, ['"', "'"]), grammar: css },
];
