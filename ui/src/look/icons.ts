/** ComfyC 파일 아이콘이에요. 16칸 격자에 같은 굵기의 선으로 그려요. */
const TONES = {
  teal: ["#5CC8A1", "#14795A"], blue: ["#6FB2EE", "#1F63A8"], purple: ["#C39BE8", "#8038A3"], amber: ["#E8B65C", "#8F6200"], coral: ["#F2937F", "#B23A26"],
  green: ["#8CCB74", "#2F7330"], gray: ["#95A39D", "#5B6B64"],
} as const;
type Tone = keyof typeof TONES;

const page = "M4 1.75h5.2L12.75 5.3v7.95a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V2.75a1 1 0 0 1 1-1Z";
const fold = "M9 2v3.5h3.5";
const bigC = "M8.6 4.6A4.4 4.4 0 1 0 8.6 11.4";
const folder = "M1.75 12.25v-8.5a1 1 0 0 1 1-1h3.1l1.6 1.75h5.8a1 1 0 0 1 1 1v6.75a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1Z";
const folderOpen = "M1.75 12.5V3.75a1 1 0 0 1 1-1h3.1l1.6 1.75h4.8a1 1 0 0 1 1 1V7M1.9 12.9 3.7 7.6a.9.9 0 0 1 .85-.6h9.1a.7.7 0 0 1 .66.92l-1.55 4.7a.9.9 0 0 1-.85.63H2.2Z";

/** [색, 선, 채울 부분] */
const ICONS: Record<string, [Tone, string, string?]> = {
  file: ["gray", `${page}${fold}`],
  text: ["gray", `${page}${fold}M5.5 8.2h4.8M5.5 11h3.2`],
  c: ["blue", "M11.4 4.4A5 5 0 1 0 11.4 11.6"],
  cpp: ["teal", `${bigC}M9.4 8h2.4M10.6 6.8v2.4M13 8h2.4M14.2 6.8v2.4`],
  h: ["purple", "M4.5 2.75v10.5M4.5 8.6c.6-1.5 1.9-2.3 3.4-2.3 2 0 3.1 1.2 3.1 3.2v3.75"],
  hpp: ["purple", "M2.5 2.75v10.5M2.5 8.6c.5-1.4 1.5-2.1 2.7-2.1 1.6 0 2.5 1 2.5 2.8v3.95M9.4 5h2.4M10.6 3.8v2.4M13 5h2.4M14.2 3.8v2.4"],
  cmake: ["amber", "M8 2 14.25 13.25H1.75ZM8 2v6.6M1.75 13.25 8 8.6l6.25 4.65"],
  stoke: ["coral", "M8.2 1.75c.5 2.5 4.3 4.1 4.3 7.8A4.5 4.5 0 0 1 8 14.25a4.5 4.5 0 0 1-4.5-4.6c0-1.7.9-2.9 1.9-3.8.2 1.2.7 1.8 1.4 2.1C6.5 5.7 7 3.5 8.2 1.75Z"],
  json: ["amber", "M6 2.75H5.2a1.7 1.7 0 0 0-1.7 1.7v1.8C3.5 7.3 2.8 8 2 8c.8 0 1.5.7 1.5 1.75v1.8a1.7 1.7 0 0 0 1.7 1.7H6M10 2.75h.8a1.7 1.7 0 0 1 1.7 1.7v1.8C12.5 7.3 13.2 8 14 8c-.8 0-1.5.7-1.5 1.75v1.8a1.7 1.7 0 0 1-1.7 1.7H10"],
  markdown: ["blue", "M1.75 11.5v-7l3 3.6 3-3.6v7M12 4.5v6.75M9.8 9.2 12 11.5l2.2-2.3"],
  git: ["coral", "M5 5.75v4.5M5 10.25a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5ZM5 2.25a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5ZM11.25 3.75a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5ZM11.25 7.25c0 2.3-2.5 2.2-6.25 3"],
  settings: ["gray", "M2 4.5h6.25M12 4.5h2M2 11.5h2M7.75 11.5H14M10.1 2.7a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6ZM5.9 9.7a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6Z"],
  style: ["purple", "M6 2.5 4.6 13.5M11.4 2.5 10 13.5M2.75 5.75h11M2.25 10.25h11"],
  image: ["green", "M2.75 2.75h10.5a1 1 0 0 1 1 1v8.5a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1v-8.5a1 1 0 0 1 1-1ZM2 11.5l3.6-3.6 2.9 2.9 2-2 3.5 3.4", "M10.75 5a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2Z"],
  program: ["teal", "M2.75 2.75h10.5a1 1 0 0 1 1 1v8.5a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1v-8.5a1 1 0 0 1 1-1Z", "M6.5 5.5v5l4-2.5Z"],
  library: ["gray", "M8 1.75 13.75 4.75v6.5L8 14.25l-5.75-3v-6.5ZM2.25 4.75 8 7.75l5.75-3M8 7.75v6.5"],
  script: ["green", "M2.75 2.75h10.5a1 1 0 0 1 1 1v8.5a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1v-8.5a1 1 0 0 1 1-1ZM4.5 6l2.25 2L4.5 10M8.25 10.5h3"],
  python: ["blue", `${page}${fold}M5.5 9.75 7.25 8 5.5 6.25`],
  folder: ["gray", folder],
  folderOpen: ["gray", folderOpen],
  source: ["teal", folder, "M6.9 7.1 5.3 8.7l1.6 1.6.7-.7-.9-.9.9-.9ZM9.1 7.1l1.6 1.6-1.6 1.6-.7-.7.9-.9-.9-.9Z"],
  sourceOpen: ["teal", folderOpen],
  include: ["purple", folder, "M7.5 6.9h1v1.3h1.3v1H8.5v1.3h-1V9.2H6.2v-1h1.3Z"],
  includeOpen: ["purple", folderOpen],
  assets: ["green", folder, "M8 6.9a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5Z"],
  assetsOpen: ["green", folderOpen],
  build: ["amber", folder, "M6 7.2h4v1H6ZM6 9.3h4v1H6Z"],
  buildOpen: ["amber", folderOpen],
};

const svg = (name: string, light: boolean) => {
  const [tone, line, fill] = ICONS[name];
  const color = TONES[tone][light ? 1 : 0];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none"><path d="${line}" stroke="${color}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>${fill ? `<path d="${fill}" fill="${color}"/>` : ""}</svg>`;
};

const each = (icon: string, names: string) => names.split(" ").map((n) => [n, icon]);
const fileExtensions = Object.fromEntries([
  ...each("c", "c i"), ...each("cpp", "cpp cc cxx c++ cppm ccm cxxm ixx mpp ii ino"), ...each("h", "h"), ...each("hpp", "hpp hh hxx h++ inl ipp tpp txx"),
  ...each("cmake", "cmake"), ...each("json", "json jsonc code-snippets"), ...each("markdown", "md markdown"), ...each("text", "txt log"), ...each("style", "css"),
  ...each("image", "png jpg jpeg gif bmp ico svg webp"), ...each("program", "exe out"), ...each("library", "dll so a lib o obj pdb"),
  ...each("script", "ps1 bat cmd sh"), ...each("python", "py"), ...each("settings", "ini cfg conf toml yml yaml"),
]);
const fileNames = Object.fromEntries([
  ...each("cmake", "cmakelists.txt cmakepresets.json"), ...each("stoke", "stoke.lock"), ...each("git", ".gitignore .gitattributes .gitmodules"),
  ...each("settings", ".clang-format .clangd .editorconfig settings.json launch.json tasks.json c_cpp_properties.json"),
]);
const folders = { source: "src source sources lib libs", include: "include includes inc headers", assets: "assets images img resources res data fonts", build: "build out bin dist .build .stoke" };
const folderNames = Object.fromEntries(Object.entries(folders).flatMap(([icon, names]) => each(icon, names)));
const folderNamesExpanded = Object.fromEntries(Object.entries(folders).flatMap(([icon, names]) => each(`${icon}Open`, names)));

const mapping = (suffix: string) => {
  const to = (map: Record<string, string>) => Object.fromEntries(Object.entries(map).map(([k, v]) => [k, v + suffix]));
  return {
    file: `file${suffix}`, folder: `folder${suffix}`, folderExpanded: `folderOpen${suffix}`,
    fileExtensions: to(fileExtensions), fileNames: to(fileNames), folderNames: to(folderNames), folderNamesExpanded: to(folderNamesExpanded),
    languageIds: to({ c: "c", cpp: "cpp", cmake: "cmake", json: "json", jsonc: "json", markdown: "markdown" }),
  };
};

/** 아이콘 파일 이름과 내용이에요. */
export const iconFiles = Object.keys(ICONS).flatMap((name) => [[`${name}.svg`, svg(name, false)], [`${name}-light.svg`, svg(name, true)]]);
export const iconTheme = {
  hidesExplorerArrows: false,
  iconDefinitions: Object.fromEntries(Object.keys(ICONS).flatMap((name) => ["", "-light"].map((s) => [name + s, { iconPath: `./${name}${s}.svg` }]))),
  ...mapping(""),
  light: mapping("-light"),
};
