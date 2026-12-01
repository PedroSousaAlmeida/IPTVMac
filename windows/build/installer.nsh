; Ajustes do instalador NSIS (electron-builder inclui pelo "nsis.include").
;
; Uma versão antiga instalava em %LOCALAPPDATA%\Programs\iptv-desktop. O NSIS lembra essa pasta no
; registro (InstallLocation) e a ofereceria de novo; aqui ela vira ...\Programs\IPTV.
; customInit roda no .onInit depois do initMultiUser (que lê o registro e preenche $INSTDIR).
; O desinstalador antigo (chamado pelo instalador novo) apaga a pasta velha.
!macro customInit
  ${GetFileName} "$INSTDIR" $R9
  ${If} $R9 == "iptv-desktop"
    ${GetParent} "$INSTDIR" $R8
    StrCpy $INSTDIR "$R8\IPTV"
  ${EndIf}
!macroend
