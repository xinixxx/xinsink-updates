; A running session can contain unsaved audio. Never kill the DAW to replace it.
!macro customHeader
  LangString closeStudio ${LANG_KOREAN} "작업을 저장하고 xinsink를 완전히 종료한 다음 다시 시도해 주세요."
  LangString closeStudio ${LANG_ENGLISH} "Save your work and close xinsink before trying again."
!macroend

!macro customCheckAppRunning
  checkStudio:
    ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R0
    ${nsProcess::Unload}
    ${If} $R0 == 0
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(closeStudio)" /SD IDCANCEL IDRETRY checkStudio
      SetErrorLevel 1
      Quit
    ${EndIf}
!macroend
