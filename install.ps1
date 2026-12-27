& {
    param([string]$Action = 'install', [string]$Directory = '')
    $ErrorActionPreference = 'Stop'
    $null = Get-Command node -CommandType Application
    $file = Join-Path ([IO.Path]::GetTempPath()) ("grevcaching-" + [guid]::NewGuid() + ".cjs")
    try {
        Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/dstevens79/Omniroute_GrevCaching/releases/download/v1.0.2/grevcaching.cjs' -OutFile $file
        if ((Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash -ne '9f88f196d1fbb2cf7ccaaeeae99fd3bd97e4053544ea01513682b597b2f67aec') {
            throw 'GrevCaching download checksum mismatch.'
        }
        & node $file $Action $Directory
        if ($LASTEXITCODE -ne 0) { throw 'GrevCaching did not complete.' }
    } finally {
        Remove-Item -LiteralPath $file -ErrorAction SilentlyContinue
    }
} @args
