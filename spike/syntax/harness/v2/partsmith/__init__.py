"""Round 2 syntax, print_down as axes only. Use as: import partsmith as ps"""

from common import clearance, param
from treelib2 import make_api

Part, Joint, Assembly, _to_design = make_api(aliases=False)

__all__ = ["param", "clearance", "Part", "Joint", "Assembly"]
