@echo off
rem Resolve this script own folder so it never launches another copy of the project.
cd /d "%~dp0"
set "GRADLE_USER_HOME=%~dp0.gradle-local"
set "GRADLE_BIN="
rem Pick the first dist that actually has both gradle.bat and lib (a half-extracted dist breaks the build).
for /d %%D in ("%~dp0.gradle-local\wrapper\dists\gradle-9.5.1-bin\*") do if not defined GRADLE_BIN if exist "%%D\gradle-9.5.1\bin\gradle.bat" if exist "%%D\gradle-9.5.1\lib" set "GRADLE_BIN=%%D\gradle-9.5.1\bin\gradle.bat"
if not defined GRADLE_BIN goto nogradle
echo Gradle: "%GRADLE_BIN%"
call "%GRADLE_BIN%" runClient --offline --console=plain
if errorlevel 1 pause
exit /b 0
:nogradle
echo [ERROR] No usable gradle-9.5.1 under .gradle-local. Run gradlew.bat once first.
pause
exit /b 1
