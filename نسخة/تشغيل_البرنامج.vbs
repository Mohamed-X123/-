Set WshShell = CreateObject("WScript.Shell")

Dim scriptDir
scriptDir = Left(WScript.ScriptFullName, InStrRev(WScript.ScriptFullName, "\"))

' Run the BAT file completely hidden (window style 0)
WshShell.Run Chr(34) & scriptDir & Chr(34) & "تشغيل_النظام_CPP.bat" & Chr(34), 0, False
