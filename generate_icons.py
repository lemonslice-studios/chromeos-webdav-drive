import os
import cairosvg
from PIL import Image

def generate_icons():
    svg_path = "src/img/webdav.svg"
    temp_png = "src/img/webdav_temp.png"
    
    # 1. Convert SVG to a high-resolution PNG
    print("Converting SVG to temporary high-res PNG...")
    cairosvg.svg2png(url=svg_path, write_to=temp_png, output_width=512, output_height=512)
    
    # 2. Use Pillow to resize to target resolutions
    sizes = [16, 32, 48, 128]
    print("Generating resized icon assets using Pillow...")
    img = Image.open(temp_png)
    
    for size in sizes:
        resized_img = img.resize((size, size), Image.Resampling.LANCZOS)
        out_path = f"img/icon-{size}.png"
        resized_img.save(out_path, "PNG")
        print(f"  Saved {out_path} ({size}x{size})")
        
    # 3. Clean up the temporary file
    if os.path.exists(temp_png):
        os.remove(temp_png)
    print("Icon generation completed successfully!")

if __name__ == "__main__":
    generate_icons()
