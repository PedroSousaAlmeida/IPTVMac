@echo off
setlocal EnableExtensions EnableDelayedExpansion
title Instalar IPTV na TV Samsung
cd /d "%~dp0"

rem ------------------------------------------------------------------
rem  Instala o app IPTV numa TV Samsung (Tizen) pelo Modo Desenvolvedor.
rem  Precisa: Windows 10/11, PC e TV na mesma rede, e o arquivo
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
set "LOG=%TEMP%\iptv-instalar.log"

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
rem PowerShell nao depende do idioma do Windows; ignora 127.x e 169.254.x.
echo  PASSO 1 - Os IPs deste computador sao:
echo.
set "ACHOU="
for /f "usebackq delims=" %%a in (`powershell -NoProfile -Command "Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | ForEach-Object { '{0}   ({1})' -f $_.IPAddress, $_.InterfaceAlias }"`) do (
  echo        %%a
  set "ACHOU=1"
)
if not defined ACHOU (
  echo  [ERRO] Este PC nao parece estar conectado a uma rede.
  goto :fim
)
echo.
echo  Use o IP do Wi-Fi ou do cabo de rede (ignore "vEthernet", "VirtualBox",
echo  "VPN" e parecidos).
echo.
echo  Na TV: abra "Apps", digite 1 2 3 4 5 no controle, ligue o
echo  "Developer mode" (Modo Desenvolvedor), coloque esse IP em
echo  "Host PC IP", aperte OK e DESLIGUE E LIGUE a TV.
echo.
pause

rem --- 2. Ferramenta sdb -------------------------------------------
if not exist "%SDB%" (
  echo.
  echo  PASSO 2 - Baixando a ferramenta oficial do Tizen ^(uma vez so^)...
  if not exist "%SDBDIR%" mkdir "%SDBDIR%"
  if not exist "%SDBDIR%" (
    echo  [ERRO] Nao consegui criar a pasta "%SDBDIR%".
    goto :fim
  )
  curl.exe -L --fail -sS --connect-timeout 15 --max-time 180 -o "%SDBDIR%\%SDBZIP%" "%SDBURL%"
  if errorlevel 1 (
    del /q "%SDBDIR%\%SDBZIP%" >nul 2>&1
    echo  [ERRO] Nao consegui baixar. Confira a internet e rode de novo.
    goto :fim
  )
  tar.exe -xf "%SDBDIR%\%SDBZIP%" -C "%SDBDIR%"
  if errorlevel 1 (
    del /q "%SDBDIR%\%SDBZIP%" >nul 2>&1
    echo  [ERRO] O arquivo baixado veio com defeito. Rode de novo.
    goto :fim
  )
  if exist "%SDBDIR%\data\tools\sdb.exe" copy /y "%SDBDIR%\data\tools\*.*" "%SDBDIR%\" >nul
  del /q "%SDBDIR%\%SDBZIP%" >nul 2>&1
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
:pedir_ip
set "TVIP="
set /p "TVIP=  Digite o IP da TV (ex.: 192.168.0.25) e aperte Enter: "
rem Tira espacos, aspas e uma porta digitada junto; aceita so um IPv4.
set "TVIP=!TVIP: =!"
set "TVIP=!TVIP:"=!"
for /f "tokens=1 delims=:" %%p in ("!TVIP!") do set "TVIP=%%p"
rem Validacao pelo PowerShell (um pipe do cmd nao expande !TVIP!).
powershell -NoProfile -Command "if ('!TVIP!' -match '^\d{1,3}(\.\d{1,3}){3}$') { exit 0 } else { exit 1 }" >nul 2>&1
if errorlevel 1 (
  echo  [ERRO] Isso nao parece um IP. Digite so os numeros, ex.: 192.168.0.25
  goto :pedir_ip
)
set "TARGET=!TVIP!:26101"

"%SDB%" kill-server >nul 2>&1
"%SDB%" connect "!TVIP!"
set "CONECTOU="
rem "call": sem ele o cmd remove as aspas do caminho do sdb dentro do for /f.
for /f "tokens=1,2" %%d in ('call "%SDB%" devices') do (
  if /i "%%d"=="!TARGET!" if /i "%%e"=="device" set "CONECTOU=1"
)
if not defined CONECTOU (
  echo.
  echo  [ERRO] Nao conectou na TV !TVIP!. Confira:
  echo   - PC e TV na mesma rede;
  echo   - Modo Desenvolvedor ligado com o IP deste PC, e a TV reiniciada;
  echo   - se o Windows perguntar sobre o Firewall, clique em Permitir.
  goto :fim
)

rem --- 4. Instalar ----------------------------------------------------
echo.
echo  PASSO 4 - Instalando o app na TV...
"%SDB%" -s "!TARGET!" push "%WGT%" "%REMOTE%"
if errorlevel 1 (
  echo  [ERRO] Nao consegui enviar o arquivo para a TV.
  goto :fim
)
"%SDB%" -s "!TARGET!" shell 0 vd_appinstall %PKG% "%REMOTE%" > "%LOG%" 2>&1
type "%LOG%"
"%SDB%" -s "!TARGET!" shell rm -f "%REMOTE%" >nul 2>&1
findstr /i /c:"install completed" "%LOG%" >nul
if errorlevel 1 (
  echo.
  echo  ==============================================
  echo   [ERRO] A TV nao confirmou a instalacao.
  echo   Tire uma foto desta tela e mande para quem
  echo   te passou o app.
  echo  ==============================================
  goto :fim
)
echo.
echo  ==============================================
echo   PRONTO! O app "IPTV" esta em Apps na TV.
echo   Depois disso ele se atualiza sozinho pela
echo   internet.
echo  ==============================================

:fim
if exist "%LOG%" del /q "%LOG%" >nul 2>&1
echo.
pause
endlocal
