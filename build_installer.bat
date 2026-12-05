@echo off
REM Build the ChargeSpot Windows installer locally.
REM Requires Python 3.10+ on PATH. Inno Setup 6 (https://jrsoftware.org/isdl.php) is needed for the setup .exe.
setlocal
cd /d "%~dp0"

echo [1/4] Installing dependencies...
python -m pip install --upgrade pip || goto :error
python -m pip install -r requirements.txt pyinstaller || goto :error

echo [2/4] Running tests...
python -m pytest -q || goto :error

echo [3/4] Building one-folder app with PyInstaller...
python -m PyInstaller packaging\chargespot.spec --noconfirm --clean || goto :error

echo [4/4] Compiling installer with Inno Setup...
set "ISCC="
if exist "%ProgramFiles(x86)%\Inno Setup 6\ISCC.exe" set "ISCC=%ProgramFiles(x86)%\Inno Setup 6\ISCC.exe"
if exist "%ProgramFiles%\Inno Setup 6\ISCC.exe" set "ISCC=%ProgramFiles%\Inno Setup 6\ISCC.exe"
if "%ISCC%"=="" (
  echo Inno Setup 6 not found. The apps are built in dist\ChargeSpot\ (ChargeSpot.exe and "ChargeSpot Admin.exe")
  echo Install Inno Setup 6 and run this script again to create dist\ChargeSpot-Setup.exe
  goto :end
)
"%ISCC%" packaging\installer.iss || goto :error
echo.
echo Done: dist\ChargeSpot-Setup.exe
goto :end

:error
echo.
echo Build FAILED (error %errorlevel%).
exit /b 1

:end
endlocal
