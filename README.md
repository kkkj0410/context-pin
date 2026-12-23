# ContextPin 배포 구성

| 폴더/파일 | 용도 |
|---|---|
| `app/` | 압축 해제된 앱. `app/ContextPin.exe`를 바로 실행 (설치 불필요) |
| `dist/ContextPin-0.9.0-Portable.exe` | **작업용**: 단일 실행 파일, 설치 없이 실행 |
| `dist/ContextPin-Setup-0.9.0.exe` | **설치용**: 설치 경로 선택, 바탕화면/시작메뉴 바로가기, 제거 프로그램 등록 |
| `packaging/` | 위 두 exe를 만드는 electron-builder 설정 |
| `ContextPin-Setup-0.9.0.exe` | 원본 설치 파일 (보관용) |

## 다시 빌드하기

```
cd packaging
npm install          # 최초 1회
npm run build:portable   # 포터블만
npm run build:setup      # 설치 파일만
npm run build:all        # 둘 다
```

`app/` 폴더 내용(특히 `app/resources/app.asar`)을 교체한 뒤 빌드하면 새 버전이 나옵니다.
버전을 올리려면 `packaging/package.json`의 `version`을 바꾸세요.
