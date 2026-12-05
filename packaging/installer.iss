; Inno Setup 6 script for ChargeSpot
; Build after PyInstaller:  ISCC.exe packaging\installer.iss   (optionally /DMyAppVersion=1.0.0)
; Output: dist\ChargeSpot-Setup.exe

#ifndef MyAppVersion
  #define MyAppVersion "1.0.0"
#endif
#define MyAppName "ChargeSpot"
#define MyAppPublisher "ChargeSpot Team – CS 1350 Software Engineering 1"
#define MyAppExeName "ChargeSpot.exe"

[Setup]
AppId={{6C2E3B0A-9F4D-4E8B-A1C7-3D5F2B8E1350}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
OutputDir=..\dist
OutputBaseFilename=ChargeSpot-Setup
SetupIconFile=chargespot.ico
UninstallDisplayIcon={app}\{#MyAppExeName}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
Source: "..\dist\ChargeSpot\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{group}\Uninstall {#MyAppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#MyAppName}}"; Flags: nowait postinstall skipifsilent

; The per-user data folder (%LOCALAPPDATA%\ChargeSpot: database, backups) is intentionally kept on
; uninstall so no data is lost. Delete it manually for a full clean-up.
