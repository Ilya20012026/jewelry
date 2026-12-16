@echo off
chcp 65001 >nul
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8
set OPENAI_API_BASE=https://api.zveno.ai/v1
if not defined OPENAI_API_KEY (
  echo Define OPENAI_API_KEY in your Windows environment before starting Aider.
  exit /b 1
)cd /d "C:\Users\Илья Владимирович\Documents\GitHub\jewelry"
"C:\Users\Илья Владимирович\.local\bin\aider.exe" --model openai/deepseek/deepseek-v3.1-terminus
pause