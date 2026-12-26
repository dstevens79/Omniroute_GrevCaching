& {
    param([string]$Action = 'install', [string]$Directory = '')
    $ErrorActionPreference = 'Stop'
    $null = Get-Command node -CommandType Application
    $file = Join-Path ([IO.Path]::GetTempPath()) ("grevcaching-" + [guid]::NewGuid() + ".cjs")
    try {
        Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/dstevens79/Omniroute_GrevCaching/releases/download/v1.0.0/grevcaching.cjs' -OutFile $file
        if ((Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash -ne '805b97ee9118c0197f4cf0c54673cdcabbb9265766b364d1a1d5deeeedc2f544') {
            throw 'GrevCaching download checksum mismatch.'
        }
        & node $file $Action $Directory
        if ($LASTEXITCODE -ne 0) { throw 'GrevCaching did not complete.' }
    } finally {
        Remove-Item -LiteralPath $file -ErrorAction SilentlyContinue
    }
} @args
