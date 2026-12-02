Option Explicit

Dim shell, fileSystem, launcherPath
Set shell = CreateObject("WScript.Shell")
Set fileSystem = CreateObject("Scripting.FileSystemObject")
launcherPath = fileSystem.BuildPath(fileSystem.GetParentFolderName(WScript.ScriptFullName), "Run_RestaurantPOS.bat")

If Not fileSystem.FileExists(launcherPath) Then
    MsgBox "لم يتم العثور على Run_RestaurantPOS.bat بجوار ملف التشغيل.", vbCritical, "Restaurant POS"
    WScript.Quit 1
End If

shell.Run """" & launcherPath & """", 0, False
