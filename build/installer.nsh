; Meldet EchoWP-Texter bei Windows als PDF-Programm an, damit es unter
; Einstellungen → Apps → Standard-Apps auswählbar ist.
!macro customInstall
  WriteRegStr SHCTX "Software\EchoWP-Texter\Capabilities" "ApplicationName" "EchoWP-Texter"
  WriteRegStr SHCTX "Software\EchoWP-Texter\Capabilities" "ApplicationDescription" "PDF lesen, bearbeiten, schwärzen und mit KI verstehen"
  WriteRegStr SHCTX "Software\EchoWP-Texter\Capabilities" "ApplicationIcon" "$INSTDIR\EchoWP-Texter.exe,0"
  WriteRegStr SHCTX "Software\EchoWP-Texter\Capabilities\FileAssociations" ".pdf" "EchoWP-Texter.pdf"
  WriteRegStr SHCTX "Software\EchoWP-Texter\Capabilities\MimeAssociations" "application/pdf" "EchoWP-Texter.pdf"
  WriteRegStr SHCTX "Software\RegisteredApplications" "EchoWP-Texter" "Software\EchoWP-Texter\Capabilities"
  WriteRegStr SHCTX "Software\Classes\Applications\EchoWP-Texter.exe\SupportedTypes" ".pdf" ""
  WriteRegStr SHCTX "Software\Classes\Applications\EchoWP-Texter.exe\shell\open\command" "" '"$INSTDIR\EchoWP-Texter.exe" "%1"'
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend

!macro customUnInstall
  DeleteRegValue SHCTX "Software\RegisteredApplications" "EchoWP-Texter"
  DeleteRegKey SHCTX "Software\EchoWP-Texter"
  DeleteRegKey SHCTX "Software\Classes\Applications\EchoWP-Texter.exe"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend
