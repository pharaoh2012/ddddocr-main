"""从 stdin 读取 base64 图片，输出 ddddocr 识别结果。"""

import base64
import sys

import ddddocr


def main() -> None:
    raw = sys.stdin.buffer.read().strip()
    if not raw:
        raise SystemExit("empty input")

    image_bytes = base64.b64decode(raw)
    ocr = ddddocr.DdddOcr(show_ad=False)
    sys.stdout.write(ocr.classification(image_bytes))


if __name__ == "__main__":
    main()
