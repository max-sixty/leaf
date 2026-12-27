# Prepare a Windows machine from GitHub for the desk (`desk.py`): the commands and NVDA in
# C:\listen, browsers that open straight onto the page, and a user to come in as.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

New-Item -ItemType Directory -Force C:\listen\bin, C:\listen\nvda\scratchpad | Out-Null
Copy-Item $PSScriptRoot\*.py, $PSScriptRoot\*.html C:\listen
Copy-Item $PSScriptRoot\nvda.ini C:\listen\nvda
Copy-Item -Recurse $PSScriptRoot\synthDrivers C:\listen\nvda\scratchpad

python -m pip install --quiet --disable-pip-version-check comtypes==1.5.1 pillow==13.0.0
npm install --silent --prefix C:\listen\guidepup '@guidepup/guidepup@0.40.0' '@guidepup/setup@0.29.3'
Push-Location C:\listen\guidepup
$env:GUIDEPUP_SCREEN_READERS_PATH = 'C:\listen\readers'
npx guidepup install nvda
Pop-Location

# Git's bash otherwise rewrites an argument such as /name into a Windows path.
$python = (Get-Command python).Source
foreach ($name in 'hear', 'open', 'look') {
    "#!/bin/bash`nMSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' exec '$python' 'C:\listen\ask.py' $name `"`$@`"`n" |
        Set-Content -NoNewline C:\listen\bin\$name
}
$path = [Environment]::GetEnvironmentVariable('Path', 'Machine')
[Environment]::SetEnvironmentVariable('Path', "C:\listen\bin;$path", 'Machine')
'C:\listen\bin' >> $env:GITHUB_PATH

$chrome = 'HKLM:\SOFTWARE\Policies\Google\Chrome'
New-Item -Force $chrome | Out-Null
foreach ($policy in 'BrowserSignin', 'DefaultBrowserSettingEnabled', 'MetricsReportingEnabled',
    'PasswordManagerEnabled', 'PrivacySandboxPromptEnabled', 'PromotionalTabsEnabled') {
    Set-ItemProperty $chrome $policy 0 -Type DWord
}
# Chrome lays a bar over the first pages that offers to restore tabs. It counts how often.
'{"browser": {"session_restore_infobar_times_shown": 1000}}' |
    Set-Content 'C:\Program Files\Google\Chrome\Application\initial_preferences'
$firefox = 'C:\Program Files\Mozilla Firefox\distribution'
New-Item -ItemType Directory -Force $firefox | Out-Null
@{
    policies = @{
        DisableAppUpdate = $true
        DisableTelemetry = $true
        DontCheckDefaultBrowser = $true
        OfferToSaveLogins = $false
        # Firefox otherwise has Windows ask whether to pin it to the taskbar.
        Preferences = @{ 'browser.bypassAutoTriggerActions' = @{ Value = $true; Status = 'locked' } }
        OverrideFirstRunPage = ''
        OverridePostUpdatePage = ''
        SkipTermsOfUse = $true
        UserMessaging = @{ SkipOnboarding = $true; FeatureRecommendations = $false }
    }
} | ConvertTo-Json -Depth 4 | Set-Content $firefox\policies.json

Set-DisplayResolution 1920 1080 -Force

# `phone.ts` comes in as `runner`, whom only a key lets in: nobody learns this password.
$password = ConvertTo-SecureString "$(New-Guid)Aa1" -AsPlainText -Force
New-LocalUser runner -Password $password | Out-Null
Add-LocalGroupMember Users runner
New-Item -Force HKLM:\SOFTWARE\OpenSSH | Out-Null
Set-ItemProperty HKLM:\SOFTWARE\OpenSSH DefaultShell 'C:\Program Files\Git\bin\bash.exe'
Set-ItemProperty HKLM:\SOFTWARE\OpenSSH DefaultShellCommandOption '-c'
