' Starts Zermelo Alert in the background, without a command window.
' The batch file does the checks and starts the app. A background start writes
' its output to data\launcher.log, so a failed start can still be investigated.
Option Explicit

Dim shell, folder
Set shell = CreateObject("WScript.Shell")
folder = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = folder
shell.Run Chr(34) & folder & "\Install Zermelo Alert.bat" & Chr(34) & " --hidden", 0, False
