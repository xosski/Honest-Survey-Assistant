from __future__ import annotations

from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional
import json


@dataclass
class UserProfile:
    """Facts that the assistant is allowed to use as survey answers."""

    name: str = ""
    age: Optional[int] = None
    birth_year: Optional[int] = None
    gender: str = ""
    marital_status: str = ""
    city: str = ""
    state: str = ""
    zip_code: str = ""
    country: str = ""
    occupation: str = ""
    employment_status: str = ""
    industry: str = ""
    years_employed: Optional[int] = None
    household_size: Optional[int] = None
    dependent_children_under_18: Optional[int] = None
    housing_status: str = ""
    phone_brand: str = ""
    phone_os: str = ""
    computer_os: str = ""
    internet_provider: str = ""
    owns_vehicle: Optional[bool] = None
    vehicle_make: str = ""
    vehicle_model: str = ""
    vehicle_year: Optional[int] = None
    gaming_platforms: List[str] = field(default_factory=list)
    streaming_services: List[str] = field(default_factory=list)
    interests: List[str] = field(default_factory=list)
    facts: Dict[str, str] = field(default_factory=dict)

    @classmethod
    def from_file(cls, path: str | Path) -> "UserProfile":
        data: Any = json.loads(Path(path).read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            raise ValueError("Profile must be a JSON object")

        allowed = set(cls.__dataclass_fields__)
        unknown = set(data) - allowed
        if unknown:
            raise ValueError(f"Unknown profile fields: {', '.join(sorted(unknown))}")
        if not isinstance(data.get("facts", {}), dict):
            raise ValueError("Profile 'facts' must be an object")
        for field_name in ("gaming_platforms", "streaming_services", "interests"):
            if not isinstance(data.get(field_name, []), list):
                raise ValueError(f"Profile '{field_name}' must be a list")
        return cls(**data)

    def save(self, path: str | Path) -> None:
        Path(path).write_text(
            json.dumps(asdict(self), indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
