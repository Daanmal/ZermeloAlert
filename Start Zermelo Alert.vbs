' Opens the Zermelo Alert dashboard. If the app is already running, the
' browser is opened directly; otherwise the batch file starts it hidden.
' A background start writes its output to data\launcher.log, so a failed
' start can still be investigated.
Option Explicit

Dim shell, folder, port, host, url, http, healthy, background, extra, index
Set shell = CreateObject("WScript.Shell")
folder = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = folder

' Start-at-login passes /background: start the app hidden and do not open a
' browser every time the user signs in.
background = False
For index = 0 To WScript.Arguments.Count - 1
  If LCase(WScript.Arguments(index)) = "/background" Then background = True
Next

port = Trim(shell.Environment("PROCESS")("PORT"))
If port = "" Then port = "3000"
host = Trim(shell.Environment("PROCESS")("HOST"))
If host = "" Or host = "0.0.0.0" Or host = "::" Or LCase(host) = "localhost" Then host = "127.0.0.1"
url = "http://" & host & ":" & port

' An already running copy answers its health check. Open the dashboard
' directly: starting the batch file again would touch the launcher log the
' running copy still has open.
healthy = False
On Error Resume Next
Set http = CreateObject("WinHttp.WinHttpRequest.5.1")
http.Open "GET", url & "/api/health", False
http.SetTimeouts 2000, 2000, 2000, 2000
http.Send
If Err.Number = 0 Then
  If http.Status = 200 Then
    If InStr(1, http.ResponseText, "zermelo-alert", vbTextCompare) > 0 Then healthy = True
  End If
End If
Err.Clear
On Error GoTo 0

If healthy Then
  If background Then WScript.Quit
  On Error Resume Next
  shell.Run url, 1, False
  If Err.Number = 0 Then WScript.Quit
  Err.Clear
  On Error GoTo 0
End If

extra = " --hidden"
If background Then extra = extra & " --background"
shell.Run Chr(34) & folder & "\Install Zermelo Alert.bat" & Chr(34) & extra, 0, False
