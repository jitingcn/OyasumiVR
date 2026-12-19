Unicode true
Name "OyasumiVR ${VERSION}"
OutFile "${OUTPUT}"
RequestExecutionLevel user
SilentInstall silent
SetCompress off

Section
  MessageBox MB_OKCANCEL|MB_ICONINFORMATION "OyasumiVR now uses a new installer. Before continuing, close OyasumiVR and uninstall the old version from Windows Settings. Leave the option to delete app data unchecked to keep your settings.$\r$\n$\r$\nAfter removing the old version, click OK to start OyasumiVR ${VERSION} setup." IDCANCEL done
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File /oname=OyasumiVR-setup.exe "${SETUP}"
  ExecWait '"$PLUGINSDIR\OyasumiVR-setup.exe"'
  IfErrors 0 done
  MessageBox MB_ICONSTOP "Setup could not start. Download OyasumiVR-setup.exe from github.com/Raphiiko/OyasumiVR/releases."
  done:
SectionEnd
