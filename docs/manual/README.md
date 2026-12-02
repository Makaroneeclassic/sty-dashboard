# คู่มือการใช้งาน (PDF)

แก้เนื้อหาที่ `manual.html` แล้วสร้าง PDF ใหม่ด้วย Chrome:

```bash
cd docs/manual
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --no-pdf-header-footer \
  --print-to-pdf="$PWD/คู่มือการใช้งานระบบร้าน-STY.pdf" "file://$PWD/manual.html"
```

ฟอนต์ Sarabun (SIL Open Font License) อยู่ในโฟลเดอร์นี้
