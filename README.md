# xinsink · Windows 업데이트

Windows x64용 xinsink 0.20.0 이상에서 사용할 수 있는 업데이트입니다.
[최신 버전 보기](https://github.com/xinixxx/xinsink-updates/releases/latest)

## 앱에서 한 번만 설정하기

1. xinsink에서 **환경설정 → 업데이트**를 엽니다.
2. **업데이트 경로**를 **GitHub**로 바꿉니다.
3. **공개 저장소**에 `xinixxx/xinsink-updates`를 입력하고 **저장 후 확인**을 누릅니다.

새 버전이 나오면 녹음을 마친 뒤 **저장 후 업데이트**를 누르세요. 같은 버전을 사용 중이면 업데이트할 필요가 없습니다.

## 배포 파일 안내

`xinsink-win-x64.xup`은 기존 앱이 읽는 서명된 업데이트 파일입니다. 처음 설치할 때는 별도의 Windows 실행판이 필요합니다.

## 배포 관리

기본 브랜치의 `xinsink-win-x64.xup`을 새 버전으로 교체하면 GitHub Actions가 서명과 버전 순서를 확인하고 정식 릴리스를 만듭니다. 이후 해당 버전의 업데이트 모듈이 공개 릴리스를 다시 받아 원본과 비교합니다. [실행 결과 확인](https://github.com/xinixxx/xinsink-updates/actions)
