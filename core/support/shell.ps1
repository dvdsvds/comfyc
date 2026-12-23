# 터미널을 열 때 실행돼요. VS Code의 셸 통합 신호(OSC 633)를 보내서 명령마다 성공/실패 점이 생겨요.
# 명령줄로 전달되므로 큰따옴표는 쓰지 않아요.
$utf8 = [Text.UTF8Encoding]::new($false)
try { [Console]::InputEncoding = $utf8; [Console]::OutputEncoding = $utf8 } catch {}
$global:OutputEncoding = $utf8
$global:__ide = @{ Prompt = $function:prompt; ReadLine = $function:PSConsoleHostReadLine; Ran = $false; LastId = $null }
function global:__ide_mark([string]$text) { [string][char]27 + ']633;' + $text + [char]7 }
function global:__ide_escape([string]$text) {
    [regex]::Replace($text, '[\\\n\r;\x00-\x1f]', { param($m) -join ([Text.Encoding]::UTF8.GetBytes($m.Value) | ForEach-Object { '\x{0:x2}' -f $_ }) })
}
function global:prompt {
    $ok = $?
    $native = $global:LASTEXITCODE
    $out = ''
    if ($global:__ide.Ran) {
        # 문법이 틀린 명령은 기록에 남지 않아요.
        $id = (Get-History -Count 1).Id
        $code = if ($id -eq $global:__ide.LastId) { 1 } elseif ($ok) { 0 } elseif ($native) { $native } else { 1 }
        $global:__ide.LastId = $id
        $out += __ide_mark ('D;' + $code)
    }
    $global:__ide.Ran = $false
    $out += __ide_mark 'A'
    if ($pwd.Provider.Name -eq 'FileSystem') { $out += __ide_mark ('P;Cwd=' + (__ide_escape $pwd.ProviderPath)) }
    $out += -join (& $global:__ide.Prompt)
    $out += __ide_mark 'B'
    $global:LASTEXITCODE = $native
    $out
}
if ($global:__ide.ReadLine) {
    function global:PSConsoleHostReadLine {
        $line = & $global:__ide.ReadLine
        if ($line -and $line.Trim()) {
            $global:__ide.Ran = $true
            [Console]::Write((__ide_mark ('E;' + (__ide_escape $line))) + (__ide_mark 'C'))
        }
        $line
    }
}
if ($env:OS -eq 'Windows_NT') { [Console]::Write((__ide_mark 'P;IsWindows=True')) }
