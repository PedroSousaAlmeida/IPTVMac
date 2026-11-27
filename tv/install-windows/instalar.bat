@echo off
setlocal EnableExtensions
title Instalar IPTV na TV Samsung
cd /d "%~dp0"

rem ------------------------------------------------------------------
rem  Instala o app IPTV numa TV Samsung (Tizen) pelo Modo Desenvolvedor.
rem  Precisa: Windows 10/11, PC e TV na mesma rede Wi-Fi, e o arquivo
rem  IPTV.wgt nesta mesma pasta.
rem  O sdb.exe (ferramenta oficial do Tizen) e baixado do site do Tizen
rem  na primeira vez.
rem ------------------------------------------------------------------

set "PKG=IptvMacTv0"
set "WGT=%~dp0IPTV.wgt"
set "SDBDIR=%~dp0sdb"
set "SDB=%SDBDIR%\sdb.exe"
set "SDBZIP=sdb_4.2.36_windows-64.zip"
set "SDBURL=https://download.tizen.org/sdk/tizenstudio/official/binary/%SDBZIP%"
set "REMOTE=/home/owner/share/tmp/sdk_tools/iptv.wgt"

echo.
echo  ==============================================
echo     Instalar IPTV na TV Samsung
echo  ==============================================
echo.

if not exist "%WGT%" (
  echo  [ERRO] Nao achei o arquivo IPTV.wgt nesta pasta.
  echo         Descompacte o kit inteiro e rode este arquivo de dentro da pasta.
  goto :fim
)

rem --- 1. IP deste PC (para colocar na TV) ---------------------------
echo  PASSO 1 - O IP deste computador e:
echo.
for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /c:"IPv4"') do echo        %%a
echo.
echo  Na TV: abra "Apps", digite 1 2 3 4 5 no controle, ligue o
echo  "Developer mode" (Modo Desenvolvedor), coloque o IP acima em
echo  "Host PC IP", aperte OK e DESLIGUE E LIGUE a TV.
echo.
pause

rem --- 2. Ferramenta sdb -------------------------------------------
if not exist "%SDB%" (
  echo.
  echo  PASSO 2 - Baixando a ferramenta oficial do Tizen ^(uma vez so^)...
  if not exist "%SDBDIR%" mkdir "%SDBDIR%"
  curl -L --fail -s -o "%SDBDIR%\%SDBZIP%" "%SDBURL%"
  if errorlevel 1 (
    echo  [ERRO] Nao consegui baixar. Confira a internet e rode de novo.
    goto :fim
  )
  tar -xf "%SDBDIR%\%SDBZIP%" -C "%SDBDIR%"
  if exist "%SDBDIR%\data\tools\sdb.exe" (
    copy /y "%SDBDIR%\data\tools\*.*" "%SDBDIR%\" >nul
  )
  if not exist "%SDB%" (
    echo  [ERRO] Nao achei o sdb.exe depois de baixar.
    goto :fim
  )
)

rem --- 3. Conectar na TV --------------------------------------------
echo.
echo  PASSO 3 - Na TV: Configuracoes ^> Geral ^> Rede ^> Status da rede ^>
echo  Configuracoes de IP. Anote o "Endereco IP" da TV.
echo.
set /p TVIP=  Digite o IP da TV e aperte Enter:
if "%TVIP%"=="" goto :fim

"%SDB%" kill-server >nul 2>&1
"%SDB%" connect %TVIP%
"%SDB%" devices | findstr /i "%TVIP%" >nul
if errorlevel 1 (
  echo.
  echo  [ERRO] Nao conectou na TV. Confira:
  echo   - PC e TV na mesma rede;
  echo   - Modo Desenvolvedor ligado com o IP deste PC, e a TV reiniciada;
  echo   - se o Windows perguntar sobre o Firewall, clique em Permitir.
  goto :fim
)

rem --- 4. Instalar ----------------------------------------------------
echo.
echo  PASSO 4 - Instalando o app na TV...
"%SDB%" -s %TVIP%:26101 push "%WGT%" %REMOTE%
if errorlevel 1 (
  echo  [ERRO] Nao consegui enviar o arquivo para a TV.
  goto :fim
)
"%SDB%" -s %TVIP%:26101 shell 0 vd_appinstall %PKG% %REMOTE%
echo.
echo  ==============================================
echo   Se apareceu "install completed" acima: PRONTO!
echo   O app "IPTV" esta em Apps na TV. Depois disso
echo   ele se atualiza sozinho pela internet.
echo  ==============================================

:fim
echo.
pause
endlocal
