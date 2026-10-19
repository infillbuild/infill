from build123d import *
import partsmith as ps

on_plate = (Align.CENTER, Align.CENTER, Align.MIN)

# Base
base_l = ps.param("base_length", 120, unit="mm")
base_w = ps.param("base_depth", 40, unit="mm")
base_h = ps.param("base_height", 15, unit="mm")
slot_depth = ps.param("slot_depth", 10, unit="mm")

# Sign plate
plate_l = ps.param("plate_length", 110, unit="mm")
plate_h = ps.param("plate_height", 50, unit="mm")
plate_t = ps.param("plate_thickness", 3, unit="mm")
text_h = ps.param("text_height", 10, unit="mm", doc="cap height of the embossed text")
emboss = ps.param("emboss", 0.8, unit="mm")
label = "PARTSMITH"

# End caps
cap_wall = ps.param("cap_wall", 2, unit="mm")
cap_over = ps.param("cap_overlap", 12, unit="mm", doc="how far each cap reaches over the base")


def make_text():
    """Embossed text on the plate's front (-Y) face, cap height = text_h."""
    probe = Text(label, font_size=10)
    size = 10 * text_h / probe.bounding_box().size.Y
    sketch = Text(label, font_size=size, align=(Align.CENTER, Align.CENTER))
    z_mid = (base_h + (base_h - slot_depth + plate_h)) / 2   # middle of the visible part of the plate
    # front face plane: text x -> +X, text up -> +Z, normal -> -Y (toward the viewer)
    face_plane = Plane(origin=(0, -plate_t / 2, z_mid), x_dir=(1, 0, 0), z_dir=(0, -1, 0))
    return extrude(face_plane * sketch, amount=emboss)


def model():
    slot_floor = base_h - slot_depth
    snug = ps.clearance("snug")
    sliding = ps.clearance("sliding")

    # --- Base: modeled in place, bottom at z = 0, slot (closed at the ends) along X
    base = Box(base_l, base_w, base_h, align=on_plate)
    base -= Pos(0, 0, slot_floor) * Box(plate_l + 2 * snug, plate_t + 2 * snug, slot_depth + 1, align=on_plate)

    # --- Sign plate: modeled in place, standing in the slot, front facing -Y
    plate = Pos(0, 0, slot_floor) * Box(plate_l, plate_t, plate_h, align=on_plate)
    plate = plate + make_text()

    # --- End cap: modeled in place on the +X end, closed end at +X
    in_w = base_w + 2 * sliding
    in_h = base_h + 2 * sliding
    x_in = base_l / 2 - cap_over          # open (inner) end of the cap
    x_end = base_l / 2                      # inner face of the closed end (cap pushed fully on)
    outer = Pos(x_in, 0, -sliding - cap_wall) * Box(
        cap_over + cap_wall, in_w + 2 * cap_wall, in_h + 2 * cap_wall,
        align=(Align.MIN, Align.CENTER, Align.MIN))
    cavity = Pos(x_in - 1, 0, -sliding) * Box(
        cap_over + 1, in_w, in_h, align=(Align.MIN, Align.CENTER, Align.MIN))
    # slot through the top wall so the cap slides on past the standing sign plate
    plate_gap = Pos(x_in - 1, 0, base_h) * Box(
        cap_over + 1, plate_t + 2 * 0.5, cap_wall + sliding + 1,  # 0.5 mm per side: pass-through, not a fit
        align=(Align.MIN, Align.CENTER, Align.MIN))
    cap = outer - cavity - plate_gap

    base_p = ps.Part("Base", base)                                   # slot opens upward
    plate_p = ps.Part("Sign plate", plate, print_down="+Y")          # back on the bed, text up
    cap_p = ps.Part("End cap", cap, print_down="+X")                 # closed end on the bed

    cap_r = cap_p.at(name="End cap right")
    cap_l = cap_p.at(Rot(0, 0, 180), name="End cap left")

    return ps.Assembly(
        "Desk sign",
        [base_p, plate_p, cap_l, cap_r],
        joints=[
            ps.Joint(base_p, plate_p, "snug"),
            ps.Joint(base_p, cap_l, "sliding"),
            ps.Joint(base_p, cap_r, "sliding"),
        ],
    )
