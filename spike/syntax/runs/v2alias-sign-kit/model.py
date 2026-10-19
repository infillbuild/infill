from build123d import *
import partsmith as ps

on_plate = (Align.CENTER, Align.CENTER, Align.MIN)

# Base
base_l = ps.param("base_l", 120, unit="mm", doc="base length (X)")
base_d = ps.param("base_d", 40, unit="mm", doc="base depth (Y)")
base_h = ps.param("base_h", 15, unit="mm", doc="base height")
slot_depth = ps.param("slot_depth", 10, unit="mm", doc="depth of the sign slot")

# Sign plate
plate_w = ps.param("plate_w", 110, unit="mm")
plate_h = ps.param("plate_h", 50, unit="mm")
plate_t = ps.param("plate_t", 3, unit="mm")
text = "PARTSMITH"
text_h = ps.param("text_h", 10, unit="mm", doc="cap height of the lettering")
emboss = ps.param("emboss", 0.8, unit="mm")

# End caps
cap_wall = ps.param("cap_wall", 2, unit="mm")
cap_over = ps.param("cap_over", 12, unit="mm", doc="how far each cap reaches over the base")


def make_base():
    c = ps.clearance("snug")
    body = Box(base_l, base_d, base_h, align=on_plate)
    # stopped slot, centered, sized for the plate with a snug fit on all sides
    slot = Box(plate_w + 2 * c, plate_t + 2 * c, slot_depth + 1, align=on_plate)
    return body - Pos(0, 0, base_h - slot_depth) * slot


def make_plate():
    # upright plate, bottom at z = 0, front face at y = -plate_t/2
    body = Box(plate_w, plate_t, plate_h, align=on_plate)
    # scale the font so the actual letter height is text_h
    probe = Text(text, font_size=10)
    font_size = 10 * text_h / probe.bounding_box().size.Y
    letters = Text(text, font_size=font_size)
    # Plane.XZ faces -Y with +Z as "up", so text reads correctly from the front
    raised = extrude(Plane.XZ * letters, amount=emboss)      # grows toward -Y
    return body + Pos(0, -plate_t / 2, plate_h / 2) * raised


def make_cap():
    # modeled for the +X end, with the base end face at local x = 0:
    # open toward -X, closed end wall at +X
    c = ps.clearance("sliding")
    in_d = base_d + 2 * c
    in_h = base_h + 2 * c
    in_l = cap_over + c                    # cavity reaches c past the base end
    out_d = in_d + 2 * cap_wall
    out_h = in_h + 2 * cap_wall
    out_l = in_l + cap_wall
    z_mid = base_h / 2
    outer = Pos(-cap_over + out_l / 2, 0, z_mid) * Box(out_l, out_d, out_h)
    cavity = Pos(-cap_over + in_l / 2 - 0.5, 0, z_mid) * Box(in_l + 1, in_d, in_h)
    cap = outer - cavity
    # slit in the top wall so the cap slides past the standing sign plate
    # not a fit: the plate just passes through, so keep it well clear
    slit_w = plate_t + 2 * 0.5
    slit = Pos(-cap_over + in_l / 2 - 0.5, 0, z_mid + in_h / 2) * Box(in_l + 1, slit_w, 2 * cap_wall + 1)
    return cap - slit


def model():
    base = ps.Part("Base", make_base())
    plate = ps.Part("Sign plate", make_plate(), print_down="on_back")   # flat back on the bed, text up
    cap = ps.Part("End cap", make_cap(), print_down="on_right")         # closed end (+X) on the bed

    sign = plate.at(Pos(0, 0, base_h - slot_depth))
    cap_r = cap.at(Pos(base_l / 2, 0, 0), name="Right cap")
    cap_l = cap.at(Pos(-base_l / 2, 0, 0) * Rot(0, 0, 180), name="Left cap")

    return ps.Assembly(
        "Desk sign",
        [base, sign, cap_r, cap_l],
        joints=[
            ps.Joint(base, sign, "snug"),
            ps.Joint(cap_r, base, "sliding"),
            ps.Joint(cap_l, base, "sliding"),
        ],
    )
