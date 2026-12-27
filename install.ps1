& {
    param([string]$Action = 'install', [string]$Directory = '')
    $ErrorActionPreference = 'Stop'
    $null = Get-Command node -CommandType Application
    $file = Join-Path ([IO.Path]::GetTempPath()) ("grevcaching-" + [guid]::NewGuid() + ".cjs")
    try {
        Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/dstevens79/Omniroute_GrevCaching/releases/download/v1.0.3/grevcaching.cjs' -OutFile $file
        if ((Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash -ne '54b5350e3f014a26618884cc25086005233b7aa34b19a97ceb30e46597639450') {
            throw 'GrevCaching download checksum mismatch.'
        }
        & node $file $Action $Directory
        if ($LASTEXITCODE -ne 0) { throw 'GrevCaching did not complete.' }
    } finally {
        Remove-Item -LiteralPath $file -ErrorAction SilentlyContinue
    }
} @args
