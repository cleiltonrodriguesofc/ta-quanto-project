import base64
import io
from PIL import Image, ImageDraw, ImageFont
from app.core.presentation.routers.packaging_ocr import recognize

image = Image.new("RGB", (900, 200), "white")
ImageDraw.Draw(image).text((30, 50), "EXTRATO DE TOMATE 300 g", fill="black",
                           font=ImageFont.truetype("DejaVuSans.ttf", 46))
buf = io.BytesIO()
image.save(buf, format="JPEG")
result = recognize(base64.b64encode(buf.getvalue()).decode())
assert "TOMATE" in (result["name"] or "").upper(), result
