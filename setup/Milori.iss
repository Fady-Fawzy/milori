; Makes Milori-Setup.exe out of the folder out\app, for Inno Setup 6 (https://jrsoftware.org/isinfo.php). build.ps1 calls it.
; It installs for one person only, so Windows asks for no administrator.
#ifndef Version
  #define Version "0.0.0"
#endif
#ifndef Title
  #define Title "Milori"
#endif

[Setup]
#ifdef Trial
AppId={{3D0E1E0B-3B0C-4D0B-9B0A-7A3C5E0F2222}
#else
AppId={{5C1F0E7A-9B34-4D5E-8A27-3E64D0B7C9F2}
#endif
AppName={#Title}
AppVersion={#Version}
AppVerName={#Title} {#Version}
AppPublisher=Fady Fawzy
AppContact=fady.fawzy2006@gmail.com
AppCopyright=Copyright (C) 2026-2027 Fady Fawzy
AppPublisherURL=https://github.com/Fady-Fawzy/milori
AppSupportURL=https://github.com/Fady-Fawzy/milori/issues
DefaultDirName={localappdata}\Programs\{#Title}
DisableProgramGroupPage=yes
DisableDirPage=auto
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
OutputDir=..\out
OutputBaseFilename={#Title}-Setup
SetupIconFile=..\app\app.ico
UninstallDisplayIcon={app}\Milori.exe
UninstallDisplayName={#Title}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
CloseApplications=no
VersionInfoVersion={#Version}

[Tasks]
Name: desktop; Description: "An icon on the desktop"

[InstallDelete]
Type: filesandordirs; Name: "{app}\web"

[Files]
Source: "..\out\app\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{autoprograms}\{#Title}"; Filename: "{app}\Milori.exe"; Comment: "Read PDFs and write on them by hand"
Name: "{autodesktop}\{#Title}"; Filename: "{app}\Milori.exe"; Comment: "Read PDFs and write on them by hand"; Tasks: desktop

[Run]
Filename: "{app}\Milori.exe"; Description: "Open Milori"; Flags: nowait postinstall skipifsilent

#ifndef Trial
; What the application itself has told Windows, when it was chosen for PDFs or for starting with Windows, goes with it
[Registry]
Root: HKCU; Subkey: "Software\Classes\ReadPDF.Document"; Flags: dontcreatekey uninsdeletekey
Root: HKCU; Subkey: "Software\ReadPDF"; Flags: dontcreatekey uninsdeletekey
Root: HKCU; Subkey: "Software\RegisteredApplications"; ValueType: none; ValueName: "ReadPDF"; Flags: dontcreatekey uninsdeletevalue
Root: HKCU; Subkey: "Software\Classes\.pdf\OpenWithProgids"; ValueType: none; ValueName: "ReadPDF.Document"; Flags: dontcreatekey uninsdeletevalue
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: none; ValueName: "ReadPDF"; Flags: dontcreatekey uninsdeletevalue
#endif

[Code]
// The program is asked to end by itself: it saves everything first. Its name for this is from the time when it was called ReadPDF.
function Ended(Exe: String): Boolean;
var Code, Tries: Integer; Name: String;
begin
  Name := 'ReadPDF.one' + ExtractFileName(GetEnv('MILORI_TEST'));
  Result := True;
  if not FileExists(Exe) or not CheckForMutexes(Name) then Exit;
  Exec(Exe, '--quit', '', SW_HIDE, ewNoWait, Code);
  for Tries := 1 to 60 do begin
    if not CheckForMutexes(Name) then begin Sleep(600); Exit; end;
    Sleep(250);
  end;
  Result := False;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  if not Ended(ExpandConstant('{app}\Milori.exe')) then
    Result := 'Milori is still open. Close it, then try again.';
end;

function InitializeUninstall(): Boolean;
begin
  Result := Ended(ExpandConstant('{app}\Milori.exe'));
  if not Result and not UninstallSilent then
    SuppressibleMsgBox('Milori is still open. Close it, then try again.', mbError, MB_OK, IDOK);
end;

const Key = 'Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';
// The pages are shown by Microsoft Edge WebView2. Windows 11 has it, and nearly every Windows 10.
function HasWebView(): Boolean;
var V: String;
begin
  Result := (RegQueryStringValue(HKLM, 'SOFTWARE\WOW6432Node\' + Key, 'pv', V) and (V <> '') and (V <> '0.0.0.0'))
    or (RegQueryStringValue(HKCU, 'Software\' + Key, 'pv', V) and (V <> '') and (V <> '0.0.0.0'));
end;

procedure CurStepChanged(CurStep: TSetupStep);
var Code: Integer;
begin
  if (CurStep = ssPostInstall) and not WizardSilent and not HasWebView() then
    if SuppressibleMsgBox('Milori needs Microsoft Edge WebView2, which is missing on this computer. Open Microsoft''s page to get it?', mbConfirmation, MB_YESNO, IDNO) = IDYES then
      ShellExec('open', 'https://developer.microsoft.com/microsoft-edge/webview2/#download-section', '', '', SW_SHOWNORMAL, ewNoWait, Code);
end;

// Notes are never deleted with the program
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if (CurUninstallStep = usPostUninstall) and not UninstallSilent then
    SuppressibleMsgBox('Milori is gone. Your notes are still there, in case you come back:' + #13#10#13#10 + ExpandConstant('{localappdata}\Milori') + #13#10#13#10 + 'Delete that folder if you do not want them any more.', mbInformation, MB_OK, IDOK);
end;
