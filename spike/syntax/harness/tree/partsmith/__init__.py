"""Syntax `tree`: model() returns Assembly([...]) of Parts and part.at(...) instances; orientation on Part."""

from common import clearance, param
from treelib import make_api

Part, _Placed, Joint, Assembly, _to_design = make_api(orientation_in_code=True)

__all__ = ["param", "clearance", "Part", "Joint", "Assembly"]
