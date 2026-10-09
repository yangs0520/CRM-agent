"""CRM agent: PROFILING -> MATCHING -> TARGETING & SEARCHING -> FEEDBACK LOOP."""

from .models import (
    AgentConfig,
    Customer,
    CustomerProfile,
    Dispatch,
    FeedbackEvent,
    FeedbackReport,
    Inquiry,
    MatchReport,
    Purchase,
    TargetingResult,
    Vehicle,
)

__version__ = "0.1.0"

__all__ = [
    "AgentConfig",
    "CRMAgent",
    "Customer",
    "CustomerProfile",
    "Dispatch",
    "FeedbackEvent",
    "FeedbackReport",
    "Inquiry",
    "MatchReport",
    "Purchase",
    "TargetingResult",
    "Vehicle",
    "__version__",
]


def __getattr__(name: str):  # lazy import to keep `import crm_agent` light
    if name == "CRMAgent":
        from .agent import CRMAgent

        return CRMAgent
    raise AttributeError(name)
