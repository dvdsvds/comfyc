// IDE가 자동으로 추가하는 파일이에요. 콘솔 입출력을 UTF-8로 바꿔서 한글이 깨지지 않게 해요.
extern "C" __declspec(dllimport) int __stdcall SetConsoleOutputCP(unsigned int);
extern "C" __declspec(dllimport) int __stdcall SetConsoleCP(unsigned int);

__attribute__((constructor)) static void comfyc_use_utf8_console() {
    SetConsoleOutputCP(65001);
    SetConsoleCP(65001);
}
