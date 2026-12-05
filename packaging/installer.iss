; Inno Setup 6 script for ChargeSpot – one setup file that installs the two desktop apps:
;   ChargeSpot        (drivers: world map of charging points, navigate with Google Maps, reserve)
;   ChargeSpot Admin  (administrators: place AC/DC charging points on the map, manage the network)
; Build after PyInstaller:  ISCC.exe packaging\installer.iss   (optionally /DMyAppVersion=1.1.0)
; Output: dist\ChargeSpot-Setup.exe

#ifndef MyAppVersion
  #define MyAppVersion "1.1.0"
#endif
#define MyAppName "ChargeSpot"
#define MyAppPublisher "ChargeSpot Team – CS 1350 Software Engineering 1"
#define DriverExe "ChargeSpot.exe"
#define AdminExe "ChargeSpot Admin.exe"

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
UninstallDisplayIcon={app}\{#DriverExe}
UninstallDisplayName={#MyAppName} (driver and admin apps)
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=yes

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Types]
Name: "full"; Description: "Both apps (driver app and admin app)"
Name: "driver"; Description: "Driver app only"
Name: "admin"; Description: "Admin app only"
Name: "custom"; Description: "Custom"; Flags: iscustom

[Components]
Name: "driver"; Description: "ChargeSpot – driver app (world map, navigate with Google Maps, reserve)"; Types: full driver custom
Name: "admin"; Description: "ChargeSpot Admin – admin app (place AC/DC charging points, manage the network)"; Types: full admin custom

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
; shared runtime (Python, Flask, the app, templates, map data)
Source: "..\dist\ChargeSpot\_internal\*"; DestDir: "{app}\_internal"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\dist\ChargeSpot\{#DriverExe}"; DestDir: "{app}"; Components: driver; Flags: ignoreversion
Source: "..\dist\ChargeSpot\{#AdminExe}"; DestDir: "{app}"; Components: admin; Flags: ignoreversion

[Icons]
Name: "{group}\ChargeSpot"; Filename: "{app}\{#DriverExe}"; Components: driver; Comment: "World map of EV charging points"
Name: "{group}\ChargeSpot Admin"; Filename: "{app}\{#AdminExe}"; Components: admin; Comment: "Place and manage charging points"
Name: "{group}\Uninstall ChargeSpot"; Filename: "{uninstallexe}"
Name: "{autodesktop}\ChargeSpot"; Filename: "{app}\{#DriverExe}"; Components: driver; Tasks: desktopicon
Name: "{autodesktop}\ChargeSpot Admin"; Filename: "{app}\{#AdminExe}"; Components: admin; Tasks: desktopicon

[Run]
Filename: "{app}\{#DriverExe}"; Description: "Open ChargeSpot (driver app)"; Components: driver; Flags: nowait postinstall skipifsilent
Filename: "{app}\{#AdminExe}"; Description: "Open ChargeSpot Admin"; Components: admin; Flags: nowait postinstall skipifsilent unchecked

; The shared data folder (%LOCALAPPDATA%\ChargeSpot: database, backups, app-window settings) is kept on
; uninstall so no data is lost. Delete it manually for a full clean-up.
