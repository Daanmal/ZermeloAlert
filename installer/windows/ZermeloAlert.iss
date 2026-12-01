; Zermelo Alert - Windows installer
;
; Built by .github/workflows/release.yml on a v* tag. The workflow downloads
; the current Node.js LTS into installer/windows/node first, so the setup can
; run on a PC that has no Node.js installed.
;
; To build locally (Windows, Inno Setup 6.3 or newer):
;   ISCC.exe /DMyAppVersion=1.0.0 installer\windows\ZermeloAlert.iss
; The node\ folder must contain the extracted Node.js win-x64 ZIP.

#define MyAppName "Zermelo Alert"
#define MyAppPublisher "Daanmal"
#define MyAppURL "https://github.com/Daanmal/ZermeloAlert"
#define MyAppExeName "Install Zermelo Alert.bat"

#ifndef MyAppVersion
  #define MyAppVersion "1.0.0"
#endif

[Setup]
AppId={{ce781960-a0ca-4c56-894a-3ddc14ea6e73}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
AppUpdatesURL={#MyAppURL}/releases
AppComments=Installs Zermelo Alert for this user. Includes the Node.js runtime.
DefaultDirName={localappdata}\Programs\ZermeloAlert
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=..\..\dist
OutputBaseFilename=ZermeloAlert-Setup
SetupIconFile=..\..\public\icon.ico
UninstallDisplayIcon={app}\public\icon.ico
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
VersionInfoProductName={#MyAppName}
VersionInfoDescription={#MyAppName} Setup

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: checkedonce

[Files]
; The app itself. node_modules and data are created by the app on first run;
; the Windows-only installer assets are not needed inside the installed copy.
Source: "..\..\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: ".git\*, .github\*, .tmp\*, data\*, dist\*, node_modules\*, test\*, installer\windows\*, *.log, .env, .DS_Store, install.sh, Install Zermelo Alert.command"
; The bundled runtime, prepared by the release workflow.
Source: "node\*"; DestDir: "{app}\node"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\Start Zermelo Alert.vbs"; WorkingDir: "{app}"; IconFilename: "{app}\public\icon.ico"; Comment: "Start Zermelo Alert and open the dashboard"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\Start Zermelo Alert.vbs"; WorkingDir: "{app}"; IconFilename: "{app}\public\icon.ico"; Comment: "Start Zermelo Alert and open the dashboard"; Tasks: desktopicon

[Run]
; The app's own installer checks Node.js, downloads the npm libraries once and
; starts the dashboard. It stays open while the app runs.
Filename: "{cmd}"; Parameters: "/c ""{app}\{#MyAppExeName}"""; WorkingDir: "{app}"; Description: "Set up Zermelo Alert and open the dashboard"; Flags: postinstall nowait skipifsilent runascurrentuser

[UninstallDelete]
Type: filesandordirs; Name: "{app}\node_modules"
Type: filesandordirs; Name: "{app}\data"
Type: filesandordirs; Name: "{app}\.tmp"
