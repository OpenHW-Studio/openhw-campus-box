; Inno Setup script for OpenHW Campus Box Windows Installer
#define MyAppName "OpenHW Campus Box"
#ifndef MyAppVersion
  #define MyAppVersion "1.0.0"
#endif
#define MyAppPublisher "FOSSEE / OpenHW Studio"
#define MyAppExeName "openhw-campus-cli.exe"

[Setup]
AppId={{8D6B2A1E-5B74-4F91-9A2A-0E7F1C3A9B11}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={autopf}\OpenHW-Campus-Box
DefaultGroupName={#MyAppName}
OutputDir=..\dist
OutputBaseFilename=openhw-campus-box-setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=lowest

[Files]
Source: "..\dist\openhw-campus-cli.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\install-campus.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\docker-compose.yml"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\Caddyfile"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\.env.example"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\README.md"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\OpenHW Campus Box Setup"; Filename: "powershell.exe"; Parameters: "-ExecutionPolicy Bypass -File ""{app}\install-campus.ps1"""
Name: "{group}\Uninstall OpenHW Campus Box"; Filename: "{uninstallexe}"

[Run]
Filename: "powershell.exe"; Parameters: "-ExecutionPolicy Bypass -File ""{app}\install-campus.ps1"""; Description: "Run OpenHW Campus Box Guided Setup"; Flags: postinstall skipifsilent shellexec
