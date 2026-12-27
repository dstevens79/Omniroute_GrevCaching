& {
    param([string]$Action = 'install', [string]$Directory = '')
    $ErrorActionPreference = 'Stop'
    $null = Get-Command node -CommandType Application
    $file = Join-Path ([IO.Path]::GetTempPath()) ("grevcaching-" + [guid]::NewGuid() + ".cjs")
    try {
        Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/dstevens79/Omniroute_GrevCaching/releases/download/v1.0.1/grevcaching.cjs' -OutFile $file
        if ((Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash -ne '25fff5b6f47b2291ca761be869436aeb0f53a4a728c3c1892b03b8b95e9fba4b') {
            throw 'GrevCaching download checksum mismatch.'
        }
        & node $file $Action $Directory
        if ($LASTEXITCODE -ne 0) { throw 'GrevCaching did not complete.' }
    } finally {
        Remove-Item -LiteralPath $file -ErrorAction SilentlyContinue
    }
} @args
