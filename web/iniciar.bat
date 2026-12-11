@echo off
REM A&J Music - inicia la pagina web en Windows (doble clic)
cd /d "%~dp0"
where node >nul 2>nul || (echo Falta Node.js. Instalelo desde https://nodejs.org & pause & exit /b)
if not exist node_modules (
  echo Instalando dependencias...
  call npm install
)
if not exist .mongo_cargado (
  echo Cargando datos en MongoDB...
  call npm run seed && echo ok> .mongo_cargado
)
start "" cmd /c "timeout /t 3 >nul & start http://localhost:3000"
call npm start
pause
