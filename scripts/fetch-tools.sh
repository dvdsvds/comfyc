#!/usr/bin/env bash
# 앱에 함께 넣을 Windows용 도구(stoke, Python, CMake, Ninja)를 tools/ 에 모아요.
# 사용법: scripts/fetch-tools.sh <stoke 소스 폴더>
set -euo pipefail
stoke_src=$(realpath "${1:?stoke 소스 폴더를 적어 주세요}")
cd "$(dirname "$0")/.."
PYTHON=3.13.17
CMAKE=4.1.2
NINJA=1.13.0

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
rm -rf tools
mkdir -p tools/bin

curl -fsSL -o "$work/python.zip" "https://api.nuget.org/v3-flatcontainer/python/$PYTHON/python.$PYTHON.nupkg"
unzip -q "$work/python.zip" 'tools/*' -d "$work/py"
mv "$work/py/tools" tools/python
rm -rf tools/python/{include,libs,Tools,Scripts} tools/python/Lib/{test,idlelib,tkinter,turtledemo,ensurepip,site-packages}

cp -r "$stoke_src" "$work/stoke"   # 빌드 결과물이 원본 폴더에 남지 않게 복사본을 써요.
win=(--platform win_amd64 --python-version 3.13 --only-binary=:all:)
python3 -m pip wheel -q 2>/dev/null --no-deps -w "$work" "$work/stoke"
python3 -m pip install -q --no-compile "${win[@]}" --target tools/python/Lib/site-packages "$work"/stoke_build-*.whl
rm -rf tools/python/Lib/site-packages/bin
python3 -m pip download -q --no-deps "${win[@]}" -d "$work" "cmake==$CMAKE" "ninja==$NINJA"
unzip -q "$work"/cmake-*.whl 'cmake/data/*' -d "$work/cm"
mv "$work/cm/cmake/data" tools/cmake
rm -rf tools/cmake/{doc,man} tools/cmake/bin/cmake-gui.exe
unzip -q "$work"/ninja-*.whl -d "$work/nj"
mkdir -p tools/licenses
unzip -q "$work"/cmake-*.whl '*.dist-info/*' -d tools/licenses
cp -r "$work"/nj/*.dist-info tools/licenses/
cp "$stoke_src/LICENSE" tools/licenses/stoke-LICENSE
cp "$(find "$work/nj" -name ninja.exe | head -1)" tools/bin/
printf '@echo off\r\n"%%~dp0..\\python\\python.exe" -X utf8 -m stoke %%*\r\nexit /b %%errorlevel%%\r\n' > tools/bin/stoke.cmd
find tools -name __pycache__ -type d -prune -exec rm -rf {} +
du -sh tools
