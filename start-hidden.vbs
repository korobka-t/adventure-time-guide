' Запускает start.bat в отдельном окне без привязки к текущему терминалу.
' Можно кинуть ярлык на этот файл на рабочий стол.
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = dir
shell.Run """" & dir & "\start.bat""", 1, False
