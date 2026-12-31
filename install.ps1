& {
    param([string]$Action = 'install', [string]$Directory = '')
    $ErrorActionPreference = 'Stop'
    $null = Get-Command node -CommandType Application
    $file = Join-Path ([IO.Path]::GetTempPath()) ("grevcaching-" + [guid]::NewGuid() + ".cjs")
    try {
        Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/dstevens79/Omniroute_GrevCaching/releases/download/v1.0.5/grevcaching.cjs' -OutFile $file
        if ((Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash -ne 'c24e0d1565777123e65359f8d99f0476e85dcae99871e2c09d42448f91b55b6a') {
            throw 'GrevCaching download checksum mismatch.'
        }
        & node $file $Action $Directory
        if ($LASTEXITCODE -ne 0) { throw 'GrevCaching did not complete.' }
    } finally {
        Remove-Item -LiteralPath $file -ErrorAction SilentlyContinue
    }
} @args
