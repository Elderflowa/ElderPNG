!macro customInstall
  ; Create Start Menu shortcuts
  CreateDirectory "$SMPROGRAMS\ElderPNG"
  CreateShortCut "$SMPROGRAMS\ElderPNG\ElderPNG.lnk" "$INSTDIR\ElderPNG.exe"
  CreateShortCut "$SMPROGRAMS\ElderPNG\Uninstall ElderPNG.lnk" "$INSTDIR\Uninstall.exe"
!macroend

!macro customUninstall
  ; Remove Start Menu folder
  RMDir /r "$SMPROGRAMS\ElderPNG"
!macroend