import secrets
import uuid
from datetime import date, datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from pydantic.alias_generators import to_camel


class CamelModel(BaseModel):
    """Base schema serializing fields in camelCase to match TypeScript contracts."""

    model_config = ConfigDict(
        populate_by_name=True,
        alias_generator=to_camel,
        from_attributes=True,
    )


class SocialLinkSchema(CamelModel):
    id: str
    platform: Literal["instagram", "facebook", "youtube", "x", "website"]
    label: str
    url: str


NavLinkKey = Literal[
    "home",
    "upcoming_treks",
    "destinations",
    "beginner_guide",
    "traveller_stories",
    "faqs",
    "verify_certificate",
]
NAV_LINK_KEYS: tuple[str, ...] = NavLinkKey.__args__  # type: ignore[attr-defined]


class NavLinkSchema(CamelModel):
    """One header menu entry. The key fixes where it points; admins set label and placement."""

    key: NavLinkKey
    label: str = Field(min_length=1, max_length=40)
    show_on_desktop: bool = True
    show_on_mobile: bool = True

    @field_validator("label", mode="before")
    @classmethod
    def strip_label(cls, value: object) -> object:
        return " ".join(value.split()) if isinstance(value, str) else value


class NavCtaSchema(CamelModel):
    enabled: bool = True
    label: str = Field(min_length=1, max_length=40)

    @field_validator("label", mode="before")
    @classmethod
    def strip_label(cls, value: object) -> object:
        return " ".join(value.split()) if isinstance(value, str) else value


class NavigationConfigSchema(CamelModel):
    """Header navigation, in display order: links plus the desktop and WhatsApp buttons."""

    links: list[NavLinkSchema] = Field(max_length=len(NAV_LINK_KEYS))
    desktop_cta: NavCtaSchema
    whatsapp_cta: NavCtaSchema

    @field_validator("links")
    @classmethod
    def unique_keys(cls, links: list[NavLinkSchema]) -> list[NavLinkSchema]:
        keys = [link.key for link in links]
        if len(keys) != len(set(keys)):
            raise ValueError("Each navigation link can appear only once.")
        return links


DEFAULT_NAVIGATION: dict[str, Any] = {
    "links": [
        {"key": "home", "label": "Home", "show_on_desktop": False, "show_on_mobile": True},
        {"key": "upcoming_treks", "label": "Upcoming Treks", "show_on_desktop": False,
         "show_on_mobile": True},
        {"key": "destinations", "label": "Destinations", "show_on_desktop": True,
         "show_on_mobile": True},
        {"key": "beginner_guide", "label": "New to Trekking", "show_on_desktop": False,
         "show_on_mobile": True},
        {"key": "traveller_stories", "label": "Traveller Stories", "show_on_desktop": False,
         "show_on_mobile": True},
        {"key": "faqs", "label": "FAQs", "show_on_desktop": False, "show_on_mobile": True},
        {"key": "verify_certificate", "label": "Verify Certificate", "show_on_desktop": False,
         "show_on_mobile": True},
    ],
    "desktop_cta": {"enabled": True, "label": "Explore Treks"},
    "whatsapp_cta": {"enabled": True, "label": "Chat on WhatsApp"},
}


def resolve_navigation(raw: object) -> NavigationConfigSchema:
    """Stored navigation, or the defaults when missing or no longer valid (never fail a page)."""
    if raw:
        try:
            return NavigationConfigSchema.model_validate(raw)
        except ValueError:
            pass
    return NavigationConfigSchema.model_validate(DEFAULT_NAVIGATION)


MAX_VIBE_BADGES = 4
MAX_VIBE_BADGE_LENGTH = 24

# One short "vibe" tag such as "Sunrise Summit" or "Women-Friendly".
VibeBadge = Annotated[str, Field(min_length=1, max_length=MAX_VIBE_BADGE_LENGTH)]


def clean_vibe_badges(value: object) -> object:
    """Trim badges and drop blanks and case-insensitive repeats, keeping the admin's order."""
    if not isinstance(value, list):
        return value
    cleaned: list[object] = []
    seen: set[str] = set()
    for item in value:
        if not isinstance(item, str):
            cleaned.append(item)  # left for field validation to reject
            continue
        text = " ".join(item.split())
        if text and text.casefold() not in seen:
            seen.add(text.casefold())
            cleaned.append(text)
    return cleaned


def merge_vibe_badges(*sources: object) -> list[str]:
    """Badges from stored lists (batch first, then trip), deduplicated and capped for cards."""
    merged: list[str] = []
    seen: set[str] = set()
    for source in sources:
        for item in source if isinstance(source, list) else []:
            if not isinstance(item, str):
                continue
            text = " ".join(item.split())[:MAX_VIBE_BADGE_LENGTH]
            if text and text.casefold() not in seen:
                seen.add(text.casefold())
                merged.append(text)
    return merged[:MAX_VIBE_BADGES]


ComparisonFieldKey = Literal[
    "price",
    "duration",
    "difficulty",
    "region",
    "location",
    "max_altitude",
    "next_departure",
    "upcoming_batches",
    "vibe_badges",
]
COMPARISON_FIELD_KEYS: tuple[str, ...] = ComparisonFieldKey.__args__  # type: ignore[attr-defined]


def _collapse_spaces(value: object) -> object:
    return " ".join(value.split()) if isinstance(value, str) else value


class ComparisonFieldSchema(CamelModel):
    """One row of the trek comparison table; the key fixes which trip value it shows."""

    key: ComparisonFieldKey
    label: str = Field(min_length=1, max_length=40)

    _label = field_validator("label", mode="before")(_collapse_spaces)


class TrekComparisonSchema(CamelModel):
    """Compare 2-3 treks side by side on the Destinations page."""

    enabled: bool = True
    # Button on each trip card, and the tray button that opens the comparison.
    compare_label: str = Field(min_length=1, max_length=30)
    open_label: str = Field(min_length=1, max_length=40)
    max_trips: int = Field(default=3, ge=2, le=3)
    fields: list[ComparisonFieldSchema] = Field(min_length=1, max_length=len(COMPARISON_FIELD_KEYS))

    _labels = field_validator("compare_label", "open_label", mode="before")(_collapse_spaces)

    @field_validator("fields")
    @classmethod
    def unique_fields(cls, fields: list[ComparisonFieldSchema]) -> list[ComparisonFieldSchema]:
        keys = [field.key for field in fields]
        if len(keys) != len(set(keys)):
            raise ValueError("Each comparison field can appear only once.")
        return fields


DEFAULT_TREK_COMPARISON: dict[str, Any] = {
    "enabled": True,
    "compare_label": "Compare",
    "open_label": "Compare treks",
    "max_trips": 3,
    "fields": [
        {"key": "price", "label": "Price from"},
        {"key": "duration", "label": "Duration"},
        {"key": "difficulty", "label": "Difficulty"},
        {"key": "max_altitude", "label": "Max altitude"},
        {"key": "region", "label": "Region"},
        {"key": "next_departure", "label": "Next departure"},
        {"key": "vibe_badges", "label": "Vibe"},
    ],
}


def resolve_trek_comparison(raw: object) -> TrekComparisonSchema:
    """Stored comparison settings, or the defaults when missing or no longer valid."""
    if raw:
        try:
            return TrekComparisonSchema.model_validate(raw)
        except ValueError:
            pass
    return TrekComparisonSchema.model_validate(DEFAULT_TREK_COMPARISON)


class PostBookingAddonsSchema(CamelModel):
    """Lets travellers with a confirmed, not-yet-started booking pay for extra gear."""

    enabled: bool = False
    heading: str = Field(min_length=1, max_length=60)
    description: str = Field(default="", max_length=300)
    pay_label: str = Field(min_length=1, max_length=40)
    success_message: str = Field(min_length=1, max_length=160)

    _labels = field_validator("heading", "pay_label", "success_message", mode="before")(
        _collapse_spaces
    )

    @field_validator("description", mode="before")
    @classmethod
    def strip_description(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


# Off until an admin turns it on: it takes a second online payment after booking.
DEFAULT_POST_BOOKING_ADDONS: dict[str, Any] = {
    "enabled": False,
    "heading": "Add gear to your trip",
    "description": "Rent or buy gear before your departure. It will be ready at the pickup point.",
    "pay_label": "Pay & add gear",
    "success_message": "Gear added. It is now listed on your booking pass.",
}


def resolve_post_booking_addons(raw: object) -> PostBookingAddonsSchema:
    """Stored post-booking add-on settings, or the defaults when missing or invalid."""
    if raw:
        try:
            return PostBookingAddonsSchema.model_validate(raw)
        except ValueError:
            pass
    return PostBookingAddonsSchema.model_validate(DEFAULT_POST_BOOKING_ADDONS)


def _collapse_spaces_or_none(value: object) -> object:
    if isinstance(value, str):
        return " ".join(value.split()) or None
    return value


MAX_READINESS_QUESTIONS = 8
MAX_READINESS_OPTIONS = 5
MAX_READINESS_ADVICE = 8
MAX_READINESS_WEIGHT = 10


class ReadinessOptionSchema(CamelModel):
    label: str = Field(min_length=1, max_length=80)
    # Points this answer adds; higher means better prepared.
    weight: int = Field(ge=0, le=MAX_READINESS_WEIGHT)

    _label = field_validator("label", mode="before")(_collapse_spaces)


class ReadinessQuestionSchema(CamelModel):
    question: str = Field(min_length=1, max_length=160)
    options: list[ReadinessOptionSchema] = Field(min_length=2, max_length=MAX_READINESS_OPTIONS)

    _question = field_validator("question", mode="before")(_collapse_spaces)


class ReadinessAdviceSchema(CamelModel):
    """Result thresholds and messages for one trip difficulty (null = every other trip)."""

    difficulty: str | None = Field(default=None, max_length=40)
    # Score (percent of the best possible answers) needed for each result.
    ready_min_percent: int = Field(ge=0, le=100)
    borderline_min_percent: int = Field(ge=0, le=100)
    ready_message: str = Field(min_length=1, max_length=300)
    borderline_message: str = Field(min_length=1, max_length=300)
    not_ready_message: str = Field(min_length=1, max_length=300)

    _difficulty = field_validator("difficulty", mode="before")(_collapse_spaces_or_none)
    _messages = field_validator(
        "ready_message", "borderline_message", "not_ready_message", mode="before"
    )(_collapse_spaces)

    @model_validator(mode="after")
    def thresholds_in_order(self) -> "ReadinessAdviceSchema":
        if self.borderline_min_percent > self.ready_min_percent:
            raise ValueError("The borderline score cannot be above the ready score.")
        return self


class ReadinessCheckSchema(CamelModel):
    """"Check Your Trek Readiness" quiz on the trek page, scored in the browser."""

    enabled: bool = True
    heading: str = Field(min_length=1, max_length=60)
    intro: str = Field(default="", max_length=300)
    submit_label: str = Field(min_length=1, max_length=40)
    retake_label: str = Field(min_length=1, max_length=40)
    ready_title: str = Field(min_length=1, max_length=60)
    borderline_title: str = Field(min_length=1, max_length=60)
    not_ready_title: str = Field(min_length=1, max_length=60)
    questions: list[ReadinessQuestionSchema] = Field(
        min_length=1, max_length=MAX_READINESS_QUESTIONS
    )
    advice: list[ReadinessAdviceSchema] = Field(min_length=1, max_length=MAX_READINESS_ADVICE)

    _labels = field_validator(
        "heading",
        "submit_label",
        "retake_label",
        "ready_title",
        "borderline_title",
        "not_ready_title",
        mode="before",
    )(_collapse_spaces)

    @field_validator("intro", mode="before")
    @classmethod
    def strip_intro(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("advice")
    @classmethod
    def one_default_and_unique_difficulties(
        cls, advice: list[ReadinessAdviceSchema]
    ) -> list[ReadinessAdviceSchema]:
        if sum(1 for item in advice if item.difficulty is None) != 1:
            raise ValueError("Add exactly one default result (with no difficulty).")
        named = [item.difficulty.casefold() for item in advice if item.difficulty]
        if len(named) != len(set(named)):
            raise ValueError("Each difficulty can have only one result entry.")
        return advice

    @model_validator(mode="after")
    def questions_can_score(self) -> "ReadinessCheckSchema":
        if all(max(o.weight for o in q.options) == 0 for q in self.questions):
            raise ValueError("At least one answer needs a weight above 0.")
        return self


DEFAULT_READINESS_CHECK: dict[str, Any] = {
    "enabled": True,
    "heading": "Check Your Trek Readiness",
    "intro": "Answer four quick questions to see how prepared you are for this trek.",
    "submit_label": "See my result",
    "retake_label": "Start again",
    "ready_title": "You're ready",
    "borderline_title": "Almost there",
    "not_ready_title": "Build up first",
    "questions": [
        {
            "question": "How often do you exercise?",
            "options": [
                {"label": "Rarely", "weight": 0},
                {"label": "Once or twice a week", "weight": 2},
                {"label": "Three or more times a week", "weight": 3},
            ],
        },
        {
            "question": "Can you walk 10 km in a day?",
            "options": [
                {"label": "Not yet", "weight": 0},
                {"label": "Yes, with long breaks", "weight": 2},
                {"label": "Yes, comfortably", "weight": 3},
            ],
        },
        {
            "question": "Have you trekked or hiked before?",
            "options": [
                {"label": "Never", "weight": 0},
                {"label": "Once or twice", "weight": 2},
                {"label": "Several times", "weight": 3},
            ],
        },
        {
            "question": "How do you feel climbing several floors of stairs?",
            "options": [
                {"label": "Out of breath quickly", "weight": 0},
                {"label": "Fine with a short rest", "weight": 2},
                {"label": "Comfortable", "weight": 3},
            ],
        },
    ],
    "advice": [
        {
            "difficulty": None,
            "ready_min_percent": 60,
            "borderline_min_percent": 35,
            "ready_message": "You have a good base for this trek. Keep walking regularly until "
            "departure.",
            "borderline_message": "You can do this with some preparation. Add two or three "
            "brisk walks or stair sessions a week before departure.",
            "not_ready_message": "Start with an easier trek, or train for four to six weeks "
            "first. Message us and we'll suggest a plan.",
        },
        {
            "difficulty": "Easy",
            "ready_min_percent": 40,
            "borderline_min_percent": 15,
            "ready_message": "This trek suits you well. Bring good shoes and enjoy it.",
            "borderline_message": "You'll manage this easy trek. A few walks beforehand will "
            "make it more enjoyable.",
            "not_ready_message": "Even easy treks involve hours of walking. Try a few longer "
            "walks first, or message us for advice.",
        },
        {
            "difficulty": "Moderate",
            "ready_min_percent": 60,
            "borderline_min_percent": 35,
            "ready_message": "You're well prepared for a moderate trek. Keep your routine "
            "going until departure.",
            "borderline_message": "A moderate trek is within reach. Train with stairs or "
            "inclines two or three times a week for the next few weeks.",
            "not_ready_message": "This trek may feel hard right now. Build stamina for six "
            "weeks, or pick an easy trek first.",
        },
        {
            "difficulty": "Difficult",
            "ready_min_percent": 80,
            "borderline_min_percent": 60,
            "ready_message": "You have the fitness and experience this trek needs.",
            "borderline_message": "This is a demanding trek. Train for endurance and climbing "
            "over the next six weeks and talk to us about the route.",
            "not_ready_message": "We recommend completing a moderate trek before this one. "
            "Message us and we'll help you choose.",
        },
    ],
}


def resolve_readiness_check(raw: object) -> ReadinessCheckSchema:
    """Stored readiness quiz, or the defaults when missing or no longer valid."""
    if raw:
        try:
            return ReadinessCheckSchema.model_validate(raw)
        except ValueError:
            pass
    return ReadinessCheckSchema.model_validate(DEFAULT_READINESS_CHECK)



class TrailConditionLabelsSchema(CamelModel):
    """Public badge text for each trail condition an admin can set on a trip."""

    clear: str = Field(alias="CLEAR", min_length=1, max_length=40)
    snow_covered: str = Field(alias="SNOW_COVERED", min_length=1, max_length=40)
    monsoon_lush: str = Field(alias="MONSOON_LUSH", min_length=1, max_length=40)
    permit_limited: str = Field(alias="PERMIT_LIMITED", min_length=1, max_length=40)

    _labels = field_validator(
        "clear", "snow_covered", "monsoon_lush", "permit_limited", mode="before"
    )(_collapse_spaces)


class LiveWeatherSchema(CamelModel):
    """Trek-page "Trail Conditions & Mountain Weather" card."""

    # Fetch the base-camp forecast for trips with coordinates.
    enabled: bool = True
    heading: str = Field(min_length=1, max_length=60)
    current_label: str = Field(min_length=1, max_length=40)
    forecast_label: str = Field(min_length=1, max_length=40)
    trail_label: str = Field(min_length=1, max_length=40)
    unavailable_message: str = Field(min_length=1, max_length=200)
    condition_labels: TrailConditionLabelsSchema

    _labels = field_validator(
        "heading",
        "current_label",
        "forecast_label",
        "trail_label",
        "unavailable_message",
        mode="before",
    )(_collapse_spaces)


DEFAULT_LIVE_WEATHER: dict[str, Any] = {
    "enabled": True,
    "heading": "Trail Conditions & Mountain Weather",
    "current_label": "Now at base camp",
    "forecast_label": "5-day forecast",
    "trail_label": "Trail status",
    "unavailable_message": "Live weather is unavailable right now. Message us for the latest "
    "conditions.",
    "condition_labels": {
        "CLEAR": "Clear trail",
        "SNOW_COVERED": "Snow on the trail",
        "MONSOON_LUSH": "Monsoon green",
        "PERMIT_LIMITED": "Limited permits",
    },
}


def resolve_live_weather(raw: object) -> LiveWeatherSchema:
    """Stored weather card settings, or the defaults when missing or no longer valid."""
    if raw:
        try:
            return LiveWeatherSchema.model_validate(raw)
        except ValueError:
            pass
    return LiveWeatherSchema.model_validate(DEFAULT_LIVE_WEATHER)


class CostSplitterSchema(CamelModel):
    """Trek-page "Split Cost with Friends" drawer and its shareable quote link."""

    enabled: bool = True
    open_label: str = Field(min_length=1, max_length=40)
    heading: str = Field(min_length=1, max_length=60)
    intro: str = Field(default="", max_length=300)
    per_person_label: str = Field(min_length=1, max_length=40)
    copy_label: str = Field(min_length=1, max_length=40)
    copied_message: str = Field(min_length=1, max_length=120)
    whatsapp_label: str = Field(min_length=1, max_length=40)
    # Opens the WhatsApp message; the trip, split and link are added after it.
    share_intro: str = Field(min_length=1, max_length=120)
    book_label: str = Field(min_length=1, max_length=40)
    note: str = Field(default="", max_length=200)

    _labels = field_validator(
        "open_label",
        "heading",
        "per_person_label",
        "copy_label",
        "copied_message",
        "whatsapp_label",
        "share_intro",
        "book_label",
        mode="before",
    )(_collapse_spaces)

    @field_validator("intro", "note", mode="before")
    @classmethod
    def strip_text(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


DEFAULT_COST_SPLITTER: dict[str, Any] = {
    "enabled": True,
    "open_label": "Split Cost with Friends",
    "heading": "Split the cost with friends",
    "intro": "Pick your group size, package and gear to see what each person pays, then share "
    "the plan with your group.",
    "per_person_label": "Each person pays",
    "copy_label": "Copy quote link",
    "copied_message": "Link copied. Paste it in your group chat.",
    "whatsapp_label": "Share on WhatsApp",
    "share_intro": "Here's our trek plan:",
    "book_label": "Book for the group",
    "note": "Live prices from our booking system. Seats are only held once you book.",
}


def resolve_cost_splitter(raw: object) -> CostSplitterSchema:
    """Stored splitter settings, or the defaults when missing or no longer valid."""
    if raw:
        try:
            return CostSplitterSchema.model_validate(raw)
        except ValueError:
            pass
    return CostSplitterSchema.model_validate(DEFAULT_COST_SPLITTER)


class DepartureHubSchema(CamelModel):
    """Booking-pass countdown, readiness progress, calendar links and emergency contacts."""

    enabled: bool = True
    countdown_heading: str = Field(min_length=1, max_length=60)
    departed_message: str = Field(min_length=1, max_length=160)
    readiness_heading: str = Field(min_length=1, max_length=60)
    payment_step_label: str = Field(min_length=1, max_length=60)
    contacts_step_label: str = Field(min_length=1, max_length=60)
    packing_step_label: str = Field(min_length=1, max_length=60)
    calendar_heading: str = Field(min_length=1, max_length=60)
    google_calendar_label: str = Field(min_length=1, max_length=40)
    ics_label: str = Field(min_length=1, max_length=40)
    contacts_heading: str = Field(min_length=1, max_length=60)
    contacts_intro: str = Field(default="", max_length=300)
    contacts_save_label: str = Field(min_length=1, max_length=40)
    contacts_saved_message: str = Field(min_length=1, max_length=120)

    _labels = field_validator(
        "countdown_heading",
        "departed_message",
        "readiness_heading",
        "payment_step_label",
        "contacts_step_label",
        "packing_step_label",
        "calendar_heading",
        "google_calendar_label",
        "ics_label",
        "contacts_heading",
        "contacts_save_label",
        "contacts_saved_message",
        mode="before",
    )(_collapse_spaces)

    @field_validator("contacts_intro", mode="before")
    @classmethod
    def strip_intro(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


DEFAULT_DEPARTURE_HUB: dict[str, Any] = {
    "enabled": True,
    "countdown_heading": "Countdown to departure",
    "departed_message": "Your trek has begun. Have a great climb!",
    "readiness_heading": "Your trek readiness",
    "payment_step_label": "Payment complete",
    "contacts_step_label": "Emergency contacts added",
    "packing_step_label": "Packing list ticked off",
    "calendar_heading": "Add to your calendar",
    "google_calendar_label": "Google Calendar",
    "ics_label": "Download calendar invite",
    "contacts_heading": "Emergency contacts",
    "contacts_intro": "Add someone we can call for each traveller. Only our trek team sees these.",
    "contacts_save_label": "Save contacts",
    "contacts_saved_message": "Emergency contacts saved.",
}


def resolve_departure_hub(raw: object) -> DepartureHubSchema:
    """Stored booking-pass hub settings, or the defaults when missing or no longer valid."""
    if raw:
        try:
            return DepartureHubSchema.model_validate(raw)
        except ValueError:
            pass
    return DepartureHubSchema.model_validate(DEFAULT_DEPARTURE_HUB)


MAX_ALTITUDE_LANDMARKS = 8


class AltitudeLandmarkSchema(CamelModel):
    """Named altitude reference point shown on the trek page visual elevation scale."""

    name: str = Field(min_length=1, max_length=60)
    altitude_m: int = Field(ge=0, le=9000)

    _name = field_validator("name", mode="before")(_collapse_spaces)


class AltitudeScaleSchema(CamelModel):
    """CMS-configurable altitude comparison scale rendered on `/destinations/:slug`."""

    enabled: bool = True
    heading: str = Field(min_length=1, max_length=60)
    subtitle: str = Field(default="", max_length=200)
    landmarks: list[AltitudeLandmarkSchema] = Field(min_length=2, max_length=MAX_ALTITUDE_LANDMARKS)

    _labels = field_validator("heading", mode="before")(_collapse_spaces)

    @field_validator("subtitle", mode="before")
    @classmethod
    def strip_subtitle(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def sort_and_dedupe_landmarks(self) -> "AltitudeScaleSchema":
        seen: set[str] = set()
        for lm in self.landmarks:
            key = lm.name.casefold()
            if key in seen:
                raise ValueError("Altitude landmark names must be unique.")
            seen.add(key)
        self.landmarks = sorted(self.landmarks, key=lambda lm: lm.altitude_m)
        return self


DEFAULT_ALTITUDE_SCALE: dict[str, Any] = {
    "enabled": True,
    "heading": "Elevation Benchmark Scale",
    "subtitle": "Compare this trek's highest point against famous Himalayan and Ghats heights.",
    "landmarks": [
        {"name": "Sea Level", "altitude_m": 0},
        {"name": "Munnar / Anamudi", "altitude_m": 2695},
        {"name": "Kedarkantha Summit", "altitude_m": 3810},
        {"name": "Everest Base Camp", "altitude_m": 5364},
    ],
}


def resolve_altitude_scale(raw: object) -> AltitudeScaleSchema:
    """Stored altitude scale settings, or the defaults when missing or no longer valid."""
    if raw:
        try:
            return AltitudeScaleSchema.model_validate(raw)
        except ValueError:
            pass
    return AltitudeScaleSchema.model_validate(DEFAULT_ALTITUDE_SCALE)


class SectionCopySchema(CamelModel):
    """Headings and labels for shared sections (stories, trek Q&A, category pills)."""

    stories_heading: str = Field(min_length=1, max_length=80)
    share_story_label: str = Field(min_length=1, max_length=40)
    questions_heading: str = Field(min_length=1, max_length=80)
    # {trip} is replaced with the trek title.
    questions_subtitle: str = Field(default="", max_length=200)
    all_trips_label: str = Field(min_length=1, max_length=30)


DEFAULT_SECTION_COPY: dict[str, str] = {
    "stories_heading": "Traveller Stories",
    "share_story_label": "Share Your Trek Story",
    "questions_heading": "Ask an Expedition Leader",
    "questions_subtitle": "Real questions about {trip} answered by our route leaders.",
    "all_trips_label": "All Trips",
}


def resolve_section_copy(raw: object) -> SectionCopySchema:
    """Stored section copy, or the defaults when missing or no longer valid."""
    if raw:
        try:
            return SectionCopySchema.model_validate(raw)
        except ValueError:
            pass
    return SectionCopySchema.model_validate(DEFAULT_SECTION_COPY)


class EnquiryPageSchema(CamelModel):
    """Copy for the /enquire qualification page and its unlocked state."""

    heading: str = Field(min_length=1, max_length=120)
    subtitle: str = Field(default="", max_length=300)
    submit_label: str = Field(min_length=1, max_length=40)
    success_heading: str = Field(min_length=1, max_length=120)
    success_message: str = Field(default="", max_length=400)
    brochure_cta_label: str = Field(min_length=1, max_length=40)
    whatsapp_cta_label: str = Field(min_length=1, max_length=40)
    # Pre-filled WhatsApp message; {name} and {trip} are replaced in the browser.
    whatsapp_message: str = Field(min_length=1, max_length=300)


DEFAULT_ENQUIRY_PAGE: dict[str, str] = {
    "heading": "Find your trek",
    "subtitle": "Tell us a little about your plans and unlock the brochure and prices instantly.",
    "submit_label": "Unlock trek details",
    "success_heading": "You're all set",
    "success_message": "Download the brochure below, or chat with a trek specialist now.",
    "brochure_cta_label": "Download brochure",
    "whatsapp_cta_label": "Continue to WhatsApp specialist",
    "whatsapp_message": "Hi, I'm {name} and I'd like details about {trip}.",
}


def resolve_enquiry_page(raw: object) -> EnquiryPageSchema:
    """Stored /enquire copy, or the defaults when missing or no longer valid."""
    if raw:
        try:
            return EnquiryPageSchema.model_validate(raw)
        except ValueError:
            pass
    return EnquiryPageSchema.model_validate(DEFAULT_ENQUIRY_PAGE)


class WhatsAppTemplatesSchema(CamelModel):
    """CMS-editable WhatsApp quick templates for Admin Bookings follow-ups."""

    booking_confirmed: str = Field(min_length=1, max_length=600)
    balance_reminder: str = Field(min_length=1, max_length=600)
    pickup_details: str = Field(min_length=1, max_length=600)
    certificate_ready: str = Field(min_length=1, max_length=600)


DEFAULT_WHATSAPP_TEMPLATES: dict[str, str] = {
    "booking_confirmed": (
        "Hi {name}, your seat for {trip} ({date}) is confirmed! "
        "View your pass & checklist here: {passUrl}"
    ),
    "balance_reminder": (
        "Hi {name}, gentle reminder: ₹{balance} balance is pending for {trip} ({date}). "
        "View your pass: {passUrl}"
    ),
    "pickup_details": (
        "Hi {name}, here are your boarding details for {trip} ({date}). "
        "Check pickup coordinates on your pass: {passUrl}"
    ),
    "certificate_ready": (
        "Congrats {name}! Your completion certificate for {trip} is ready on your pass: {passUrl}"
    ),
}


def resolve_whatsapp_templates(raw: object) -> WhatsAppTemplatesSchema:
    """Stored WhatsApp templates, or the defaults when missing or invalid."""
    if raw:
        try:
            return WhatsAppTemplatesSchema.model_validate(raw)
        except ValueError:
            pass
    return WhatsAppTemplatesSchema.model_validate(DEFAULT_WHATSAPP_TEMPLATES)

TripAvailabilityStatus = Literal["ACTIVE", "SEASONALLY_CLOSED", "HIDDEN"]
AnimationPreset = Literal["NONE", "SUBTLE", "CINEMATIC"]
SectionLayout = Literal["CAROUSEL", "GRID"]


BrochureDisplayMode = Literal["ALL", "RECOMMENDED_PLUS_ALTERNATIVES", "SINGLE"]

DEFAULT_BROCHURE_PRESENTATION: dict[str, Any] = {
    "display_mode": "ALL",
    "alternatives_count": 3,
    "show_edition_descriptions": False,
}


class BrochurePresentation(CamelModel):
    """Resolved public layout settings for the trip page Brochure section (never null)."""

    display_mode: BrochureDisplayMode = "ALL"
    alternatives_count: int = Field(default=3, ge=1, le=6)
    show_edition_descriptions: bool = False


def resolve_brochure_presentation(raw: object) -> BrochurePresentation:
    """Stored brochure presentation, or defaults when missing or invalid."""
    if isinstance(raw, dict):
        try:
            return BrochurePresentation.model_validate(raw)
        except ValueError:
            pass
    return BrochurePresentation()


DEFAULT_BROCHURE_SECTION_COPY: dict[str, str] = {
    "heading": "Trip Brochure",
    "description": (
        "A print-ready PDF of {trip} with the itinerary, inclusions, departures "
        "and a QR code back to this page. Handy for sharing with your group."
    ),
    "download_label": "Download Luxury Brochure (PDF)",
    "trip_design_label": "Signature edition",
    "eyebrow": "",
    "alternatives_label": "Prefer another style?",
    "view_all_label": "View all editions",
    "notice": "",
}


class BrochureSectionCopy(CamelModel):
    """Resolved public wording for the trip page Brochure section (never null)."""

    heading: str = DEFAULT_BROCHURE_SECTION_COPY["heading"]
    description: str = DEFAULT_BROCHURE_SECTION_COPY["description"]
    download_label: str = DEFAULT_BROCHURE_SECTION_COPY["download_label"]
    trip_design_label: str = DEFAULT_BROCHURE_SECTION_COPY["trip_design_label"]
    eyebrow: str = DEFAULT_BROCHURE_SECTION_COPY["eyebrow"]
    alternatives_label: str = DEFAULT_BROCHURE_SECTION_COPY["alternatives_label"]
    view_all_label: str = DEFAULT_BROCHURE_SECTION_COPY["view_all_label"]
    notice: str = DEFAULT_BROCHURE_SECTION_COPY["notice"]


def resolve_brochure_section_copy(raw: object) -> BrochureSectionCopy:
    """Stored brochure section copy, with blank or missing fields filled from defaults."""
    resolved = dict(DEFAULT_BROCHURE_SECTION_COPY)
    if isinstance(raw, dict):
        for key in DEFAULT_BROCHURE_SECTION_COPY:
            value = raw.get(key)
            if isinstance(value, str) and value.strip():
                resolved[key] = value.strip()
    return BrochureSectionCopy.model_validate(resolved)


class SiteSettingsSchema(CamelModel):
    site_title: str
    tagline: str
    logo_url: str | None = None
    footer_summary: str
    whatsapp_url: str | None = None
    social_links: list[SocialLinkSchema]
    trust_badges: list[str] = []
    navigation: NavigationConfigSchema | None = None
    trek_comparison: TrekComparisonSchema | None = None
    post_booking_addons: PostBookingAddonsSchema | None = None
    readiness_check: ReadinessCheckSchema | None = None
    live_weather: LiveWeatherSchema | None = None
    cost_splitter: CostSplitterSchema | None = None
    departure_hub: DepartureHubSchema | None = None
    altitude_scale: AltitudeScaleSchema | None = None
    enable_squad_referrals: bool = True
    referral_discount_inr: int = 250
    # Admin quick-message templates are not public; they live on AdminSettingsResponse only.
    animation_preset: AnimationPreset = "CINEMATIC"
    lead_popup_enabled: bool = True
    lead_popup_delay_seconds: int = 6
    lead_popup_badge: str = ""
    lead_popup_title: str = ""
    lead_popup_subtitle: str = ""
    lead_popup_cta_label: str = ""
    enquiry_page: EnquiryPageSchema | None = None
    section_copy: SectionCopySchema | None = None
    stories_layout: SectionLayout = "CAROUSEL"
    gallery_layout: SectionLayout = "CAROUSEL"
    # Brochure theme (e.g. "EMERALD_EXPEDITION") highlighted as the recommended edition.
    featured_brochure_template: str = "EMERALD_EXPEDITION"
    featured_brochure_badge_label: str = "Top Pick"
    brochure_section_enabled: bool = True
    brochure_picker_templates: list[str] | None = None
    brochure_section_copy: BrochureSectionCopy = Field(default_factory=BrochureSectionCopy)
    brochure_presentation: BrochurePresentation = Field(default_factory=BrochurePresentation)
    # Visible homepage section keys, so menus on any page only link to sections that exist.
    homepage_sections: list[str] = []
    online_booking_enabled: bool = True
    online_booking_paused_message: str | None = None
    online_payments_enabled: bool = True
    promo_codes_enabled: bool = True


class AnnouncementBannerSchema(CamelModel):
    id: str
    message: str
    cta_label: str
    cta_href: str
    is_visible: bool


class HeroContentSchema(CamelModel):
    headline: str
    subheadline: str
    image_url: str
    image_alt: str
    cta_label: str
    cta_href: str


MAX_HERO_SLIDES = 8
HERO_AUTOPLAY_MIN_MS = 2000
HERO_AUTOPLAY_MAX_MS = 20000


class HeroSlideSchema(CamelModel):
    """One homepage hero slide; CTAs are optional but each label needs its link."""

    id: str = Field(min_length=1, max_length=40, pattern=r"^[A-Za-z0-9_-]+$")
    image_url: str = Field(min_length=1, max_length=500)
    image_alt: str = Field(min_length=1, max_length=300)
    badge_text: str = Field(default="", max_length=60)
    headline: str = Field(min_length=1, max_length=240)
    subheadline: str = Field(default="", max_length=1000)
    primary_cta_label: str = Field(default="", max_length=80)
    primary_cta_href: str = Field(default="", max_length=300)
    secondary_cta_label: str = Field(default="", max_length=80)
    secondary_cta_href: str = Field(default="", max_length=300)

    _text = field_validator(
        "image_alt",
        "badge_text",
        "headline",
        "primary_cta_label",
        "secondary_cta_label",
        mode="before",
    )(_collapse_spaces)

    @field_validator("image_url", "subheadline", "primary_cta_href", "secondary_cta_href",
                     mode="before")
    @classmethod
    def strip_text(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def check_cta_pairs(self) -> "HeroSlideSchema":
        for which in ("primary", "secondary"):
            label = getattr(self, f"{which}_cta_label")
            href = getattr(self, f"{which}_cta_href")
            if bool(label) != bool(href):
                raise ValueError(f"The {which} button needs both a label and a link, or neither.")
        return self


def stored_hero_slides(raw: object) -> list[HeroSlideSchema]:
    """Valid stored slides in order; a slide that no longer validates is skipped."""
    slides: list[HeroSlideSchema] = []
    if isinstance(raw, list):
        for item in raw[:MAX_HERO_SLIDES]:
            try:
                slides.append(HeroSlideSchema.model_validate(item))
            except ValueError:
                continue
    return slides


class CategoryFilterSchema(CamelModel):
    id: str
    slug: str
    label: str


class CategoryDetailSchema(CategoryFilterSchema):
    description: str | None = None
    display_order: int


class BatchDatePillSchema(CamelModel):
    """One upcoming departure of the same trip, shown as a date pill on a batch card."""

    id: str
    start_date: date
    end_date: date
    seats_left: int
    booking_closed: bool = False


MAX_DATE_PILLS = 3


class TripBatchCardSchema(CamelModel):
    id: str
    trip_slug: str
    batch_code: str
    title: str
    location_summary: str
    duration_label: str
    price_formatted: str
    original_price_formatted: str | None = None
    seats_left: int
    seats_filled: int
    total_seats: int
    booking_closed: bool = False
    image_url: str
    image_alt: str
    category_slugs: list[str]
    start_date: date | None = None
    end_date: date | None = None
    difficulty: str | None = None
    region: str | None = None
    # Highest point of the trip, for the card's altitude metadata.
    max_altitude_m: int | None = None
    # The trip's next departures (this one included), earliest first, at most 3.
    date_pills: list[BatchDatePillSchema] = []
    # This departure's badges, then the trip's, deduplicated (at most 4).
    vibe_badges: list[str] = []


class BatchDiscoverySchema(CamelModel):
    """Homepage Upcoming Batches controls: filters, freshness badge, date pills, card buttons."""

    show_month_filter: bool = True
    show_region_filter: bool = True
    show_difficulty_filter: bool = True
    show_category_pills: bool = True
    show_freshness_badge: bool = True
    month_filter_label: str = Field(min_length=1, max_length=40)
    region_filter_label: str = Field(min_length=1, max_length=40)
    difficulty_filter_label: str = Field(min_length=1, max_length=40)
    any_option_label: str = Field(min_length=1, max_length=40)
    freshness_label: str = Field(min_length=1, max_length=60)
    date_pill_limit: int = Field(default=MAX_DATE_PILLS, ge=0, le=MAX_DATE_PILLS)
    primary_cta_label: str = Field(min_length=1, max_length=40)
    whatsapp_cta_enabled: bool = True
    whatsapp_cta_label: str = Field(min_length=1, max_length=40)
    # Shimmering scarcity badge on cards with this many seats left or fewer; 0 hides it.
    filling_fast_seats: int = Field(default=5, ge=0, le=50)
    filling_fast_label: str = Field(default="Filling Fast", min_length=1, max_length=30)

    @field_validator(
        "filling_fast_label",
        "month_filter_label",
        "region_filter_label",
        "difficulty_filter_label",
        "any_option_label",
        "freshness_label",
        "primary_cta_label",
        "whatsapp_cta_label",
        mode="before",
    )
    @classmethod
    def collapse_spaces(cls, value: object) -> object:
        return " ".join(value.split()) if isinstance(value, str) else value


DEFAULT_BATCH_DISCOVERY: dict[str, Any] = {
    "show_month_filter": True,
    "show_region_filter": True,
    "show_difficulty_filter": True,
    "show_category_pills": True,
    "show_freshness_badge": True,
    "month_filter_label": "Month",
    "region_filter_label": "Region",
    "difficulty_filter_label": "Difficulty",
    "any_option_label": "Any",
    "freshness_label": "Batches updated",
    "date_pill_limit": MAX_DATE_PILLS,
    "primary_cta_label": "View Dates & Book",
    "filling_fast_seats": 5,
    "filling_fast_label": "Filling Fast",
    "whatsapp_cta_enabled": True,
    "whatsapp_cta_label": "WhatsApp",
}


def resolve_batch_discovery(raw: object) -> BatchDiscoverySchema:
    """Stored homepage batch controls, or the defaults when missing or invalid."""
    if raw:
        try:
            return BatchDiscoverySchema.model_validate(raw)
        except ValueError:
            pass
    return BatchDiscoverySchema.model_validate(DEFAULT_BATCH_DISCOVERY)


class SocialMomentSchema(CamelModel):
    id: str
    caption: str
    image_url: str
    image_alt: str
    post_url: str


class SocialGalleryConfigSchema(CamelModel):
    heading: str
    subtitle: str
    cta_label: str
    cta_url: str
    moments: list[SocialMomentSchema]


class ReviewSchema(CamelModel):
    id: str
    author_name: str
    trip_title: str
    rating: int
    comment: str
    is_verified: bool


class FaqSchema(CamelModel):
    id: str
    question: str
    answer: str
    category: str


MAX_BEGINNER_GUIDE_STEPS = 3


class BeginnerGuideStepSchema(CamelModel):
    title: str = Field(min_length=1, max_length=80)
    description: str = Field(min_length=1, max_length=300)

    @field_validator("title", "description", mode="before")
    @classmethod
    def strip_text(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class BeginnerGuideSchema(CamelModel):
    """Configurable "New to trekking?" guide shown on the landing page."""

    heading: str = Field(min_length=1, max_length=160)
    subtitle: str = Field(default="", max_length=300)
    steps: list[BeginnerGuideStepSchema] = Field(
        min_length=1, max_length=MAX_BEGINNER_GUIDE_STEPS
    )

    @field_validator("heading", "subtitle", mode="before")
    @classmethod
    def strip_text(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class LandingSectionConfigSchema(CamelModel):
    key: Literal[
        "hero", "upcoming_batches", "social_gallery", "reviews", "beginner_guide", "faqs"
    ]
    visible: bool
    order: int


class LandingPageResponse(CamelModel):
    site_settings: SiteSettingsSchema
    announcement: AnnouncementBannerSchema | None = None
    hero: HeroContentSchema | None = None
    # Slides for the hero carousel; falls back to one slide built from `hero`.
    hero_slides: list[HeroSlideSchema] = []
    # Milliseconds per slide; 0 means no autoplay.
    hero_autoplay_ms: int = 0
    categories: list[CategoryFilterSchema]
    upcoming_batches: list[TripBatchCardSchema]
    social_gallery: SocialGalleryConfigSchema | None = None
    reviews: list[ReviewSchema] = []
    beginner_guide: BeginnerGuideSchema | None = None
    faqs: list[FaqSchema] = []
    sections: list[LandingSectionConfigSchema]
    batch_discovery: BatchDiscoverySchema | None = None
    # Most recent change to any listed batch, for the "Batches updated" badge.
    batches_updated_at: datetime | None = None


class BatchAvailabilitySchema(CamelModel):
    id: str
    trip_id: str
    batch_code: str
    start_date: date
    end_date: date
    price_inr: int
    price_formatted: str
    original_price_inr: int | None = None
    original_price_formatted: str | None = None
    # Optional per-seat deposit that can be paid at checkout instead of the full price.
    advance_amount_inr: int | None = None
    total_seats: int
    booked_seats: int
    reserved_seats: int
    seats_filled: int
    seats_left: int
    booking_closed: bool = False
    status: str
    # Badges specific to this departure, e.g. "Full Moon Batch".
    vibe_badges: list[str] = []


class TripSummarySchema(CamelModel):
    id: str
    slug: str
    title: str
    location_summary: str
    duration_label: str
    difficulty: str
    region: str | None = None
    short_description: str | None = None
    base_price_inr: int
    price_formatted: str
    original_price_inr: int | None = None
    original_price_formatted: str | None = None
    # Trip-wide default per-seat advance (batches and packages may set their own).
    advance_amount_inr: int | None = None
    # Display-only badge copy such as "Group Discount Available".
    group_discount_label: str | None = None
    cover_image_url: str
    cover_image_alt: str
    is_featured: bool
    categories: list[CategoryFilterSchema]
    upcoming_batches_count: int
    next_batch_date: date | None = None
    max_altitude_m: int | None = None
    vibe_badges: list[str] = []
    # ACTIVE or SEASONALLY_CLOSED (HIDDEN trips are never public).
    availability_status: TripAvailabilityStatus = "ACTIVE"
    reopens_label: str | None = None
    seasonal_notice: str | None = None


class GalleryImageSchema(CamelModel):
    url: str
    alt: str
    caption: str | None = None


MAX_ITINERARY_ALTITUDE_FT = 30000
MAX_ITINERARY_DISTANCE_KM = 100
MAX_DAY_WAYPOINTS = 10
MAX_DAY_TERRAIN = 8
MAX_DAY_TRANSPORT = 6
MAX_DAY_NOTES_LENGTH = 500
MAX_DAY_TAG_LENGTH = 60
MAX_ITINERARY_MEALS = 8
MAX_MEAL_LENGTH = 40
MAX_TRIP_TAG_LIST = 8

ITINERARY_MEALS = ("Breakfast", "Lunch", "Snacks", "Dinner")
_STANDARD_MEAL_ORDER = {meal.casefold(): idx for idx, meal in enumerate(ITINERARY_MEALS)}
_DAY_PLACE_FIELDS = ("start", "end", "highest_point", "highestPoint")
_DAY_WAYPOINT_FIELDS = ("waypoints",)


def clean_tag_list(
    value: object,
    *,
    max_items: int,
    max_length: int = MAX_DAY_TAG_LENGTH,
    label: str = "List",
) -> object:
    """Collapse whitespace, drop blanks, dedupe case-insensitively keeping order."""
    if value is None:
        return []
    if not isinstance(value, list):
        return value
    cleaned: list[str] = []
    seen: set[str] = set()
    for raw in value:
        if not isinstance(raw, str):
            raise ValueError(f"Each item in {label} must be text.")
        item = " ".join(raw.split())
        if not item:
            continue
        if len(item) > max_length:
            raise ValueError(f"Each item in {label} must be {max_length} characters or fewer.")
        key = item.casefold()
        if key in seen:
            continue
        seen.add(key)
        cleaned.append(item)
    if len(cleaned) > max_items:
        raise ValueError(f"{label} may contain at most {max_items} items.")
    return cleaned


def clean_meals_list(value: object) -> object:
    """Clean free-choice meals; keep the four standard meals first in their canonical order."""
    cleaned = clean_tag_list(
        value,
        max_items=MAX_ITINERARY_MEALS,
        max_length=MAX_MEAL_LENGTH,
        label="meals",
    )
    if not isinstance(cleaned, list):
        return cleaned
    canonical_standard = {meal.casefold(): meal for meal in ITINERARY_MEALS}
    standard = [
        canonical_standard[item.casefold()]
        for item in cleaned
        if item.casefold() in _STANDARD_MEAL_ORDER
    ]
    standard.sort(key=lambda item: _STANDARD_MEAL_ORDER[item.casefold()])
    custom = [item for item in cleaned if item.casefold() not in _STANDARD_MEAL_ORDER]
    return standard + custom


def _strip_place_location_id(place: Any) -> Any:
    if not isinstance(place, dict):
        return place
    return {k: v for k, v in place.items() if k not in ("location_id", "locationId")}


def strip_itinerary_location_ids(itinerary: Any) -> list[dict[str, Any]]:
    """Return itinerary day copies with every internal place `location_id` removed."""
    if not isinstance(itinerary, list):
        return []
    result: list[dict[str, Any]] = []
    for day in itinerary:
        if not isinstance(day, dict):
            continue
        copy_day = dict(day)
        for field in _DAY_PLACE_FIELDS:
            if field in copy_day and copy_day[field] is not None:
                copy_day[field] = _strip_place_location_id(copy_day[field])
        for field in _DAY_WAYPOINT_FIELDS:
            if isinstance(copy_day.get(field), list):
                copy_day[field] = [_strip_place_location_id(p) for p in copy_day[field]]
        result.append(copy_day)
    return result


class PublicDayPlaceSchema(CamelModel):
    """Public place summary for an itinerary day (never exposes internal location IDs)."""

    name: str = Field(min_length=1, max_length=150)
    elevation_m: int | None = Field(default=None, ge=-500, le=9000)

    @field_validator("name", mode="before")
    @classmethod
    def strip_name(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class DayPlaceSchema(PublicDayPlaceSchema):
    """Admin itinerary day place with an optional link to the location library."""

    location_id: uuid.UUID | None = None


class PublicRoutePin(CamelModel):
    """Explicitly published meeting or landmark coordinates, independent of library data."""

    latitude: float = Field(ge=-90, le=90, allow_inf_nan=False)
    longitude: float = Field(ge=-180, le=180, allow_inf_nan=False)


class _ItineraryDayBase(CamelModel):
    route_pin: PublicRoutePin | None = None
    day: int
    title: str
    description: str
    # Optional figures for the Elevation & Distance Profile: highest point reached that day
    # (feet) and distance walked that day (km).
    altitude_ft: int | None = Field(default=None, ge=0, le=MAX_ITINERARY_ALTITUDE_FT)
    distance_km: float | None = Field(default=None, ge=0, le=MAX_ITINERARY_DISTANCE_KM)
    # Optional brochure badges: overnight stay and meals included that day.
    stay: str | None = Field(default=None, max_length=80)
    meals: list[str] = Field(default_factory=list, max_length=MAX_ITINERARY_MEALS)
    duration_hours: float | None = Field(default=None, ge=0, le=48, allow_inf_nan=False)
    terrain: list[str] = Field(default_factory=list, max_length=MAX_DAY_TERRAIN)
    transport: list[str] = Field(default_factory=list, max_length=MAX_DAY_TRANSPORT)
    notes: str | None = Field(default=None, max_length=MAX_DAY_NOTES_LENGTH)

    @field_validator("stay", "notes", mode="before")
    @classmethod
    def blank_optional_text(cls, value: object) -> object:
        if isinstance(value, str):
            return " ".join(value.split()) or None
        return value

    @field_validator("meals", mode="before")
    @classmethod
    def clean_meals(cls, value: object) -> object:
        return clean_meals_list(value)

    @field_validator("terrain", mode="before")
    @classmethod
    def clean_terrain(cls, value: object) -> object:
        return clean_tag_list(value, max_items=MAX_DAY_TERRAIN, label="terrain")

    @field_validator("transport", mode="before")
    @classmethod
    def clean_transport(cls, value: object) -> object:
        return clean_tag_list(value, max_items=MAX_DAY_TRANSPORT, label="transport")


class ItineraryDaySchema(_ItineraryDayBase):
    """Admin itinerary day schema with optional library links on day places."""

    start: DayPlaceSchema | None = None
    end: DayPlaceSchema | None = None
    highest_point: DayPlaceSchema | None = None
    waypoints: list[DayPlaceSchema] = Field(default_factory=list, max_length=MAX_DAY_WAYPOINTS)


class PublicItineraryDaySchema(_ItineraryDayBase):
    """Public itinerary day schema; omits every internal `location_id`."""

    start: PublicDayPlaceSchema | None = None
    end: PublicDayPlaceSchema | None = None
    highest_point: PublicDayPlaceSchema | None = None
    waypoints: list[PublicDayPlaceSchema] = Field(
        default_factory=list, max_length=MAX_DAY_WAYPOINTS
    )


TRAVEL_MODES = ("bus", "train", "air", "road")
MAX_TRAVEL_NOTE_LENGTH = 1000
MAX_CANCELLATION_POLICY_LENGTH = 4000


class HowToReachSchema(CamelModel):
    """Per-mode travel notes for reaching the trek start; blank modes are omitted."""

    bus: str | None = Field(default=None, max_length=MAX_TRAVEL_NOTE_LENGTH)
    train: str | None = Field(default=None, max_length=MAX_TRAVEL_NOTE_LENGTH)
    air: str | None = Field(default=None, max_length=MAX_TRAVEL_NOTE_LENGTH)
    road: str | None = Field(default=None, max_length=MAX_TRAVEL_NOTE_LENGTH)

    @field_validator(*TRAVEL_MODES, mode="before")
    @classmethod
    def blank_to_none(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip() or None
        return value


def compact_how_to_reach(raw: object) -> dict[str, str] | None:
    """Keep only non-empty, known travel notes; `None` when nothing is left."""
    if not isinstance(raw, dict):
        return None
    notes = {
        mode: raw[mode].strip()[:MAX_TRAVEL_NOTE_LENGTH]
        for mode in TRAVEL_MODES
        if isinstance(raw.get(mode), str) and raw[mode].strip()
    }
    return notes or None


def clean_cancellation_policy(value: object) -> object:
    return (value.strip() or None) if isinstance(value, str) else value


# Group for packing items saved before lists had categories (flat lists of strings).
DEFAULT_PACKING_CATEGORY = "Essentials"


def group_flat_packing_items(value: object) -> object:
    """Normalize packing lists before validation.

    Legacy flat lists: loose strings are gathered into one leading "Essentials" group
    (merged into an existing group of that name). Groups that repeat a category name
    (case-insensitive) are merged into the first one, keeping item order.
    """
    if not isinstance(value, list):
        return value
    loose = [v for v in value if isinstance(v, str)]
    merged: list[object] = []
    by_name: dict[str, dict[str, Any]] = {}
    if loose:
        essentials: dict[str, Any] = {"category": DEFAULT_PACKING_CATEGORY, "items": loose}
        merged.append(essentials)
        by_name[DEFAULT_PACKING_CATEGORY.lower()] = essentials
    for entry in value:
        if isinstance(entry, str):
            continue
        category = entry.get("category") if isinstance(entry, dict) else None
        if not isinstance(category, str):
            merged.append(entry)
            continue
        key = category.strip().lower()
        items = entry.get("items")
        items = list(items) if isinstance(items, list) else []
        if key in by_name:
            by_name[key]["items"].extend(items)
            continue
        # Copies, so stored JSON loaded on a model is never modified in place.
        group = {**entry, "items": items}
        merged.append(group)
        by_name[key] = group
    return merged


class PackingCategorySchema(CamelModel):
    """One group of a trip's packing checklist, e.g. "Clothing" with its items."""

    category: str = Field(min_length=1, max_length=60)
    items: list[str] = Field(min_length=1, max_length=40)

    @field_validator("category", mode="before")
    @classmethod
    def strip_category(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("items", mode="before")
    @classmethod
    def clean_items(cls, value: object) -> object:
        if isinstance(value, list):
            return [v.strip() for v in value if isinstance(v, str) and v.strip()]
        return value

    @field_validator("items")
    @classmethod
    def limit_item_length(cls, value: list[str]) -> list[str]:
        if any(len(item) > 120 for item in value):
            raise ValueError("Packing items must be 120 characters or fewer.")
        return value


MAX_TRIP_PACKAGES = 8
_PACKAGE_ID_PATTERN = r"^[a-z0-9-]+$"


class TripPackageInputSchema(CamelModel):
    """One price tier of a trip, e.g. a pickup city. Admins may omit `id` for new tiers."""

    id: str | None = Field(default=None, min_length=1, max_length=40, pattern=_PACKAGE_ID_PATTERN)
    name: str = Field(min_length=1, max_length=80)
    pickup_location: str | None = Field(default=None, max_length=150)
    price_inr: int = Field(ge=1)
    # Genuine pre-discount reference price; must exceed `price_inr`.
    original_price_inr: int | None = Field(default=None, gt=0)
    # Per-seat deposit for this tier; must be below `price_inr`.
    advance_amount_inr: int | None = Field(default=None, gt=0)
    notes: str | None = Field(default=None, max_length=300)

    @field_validator("name", "pickup_location", "notes", mode="before")
    @classmethod
    def strip_text(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip() or None
        return value

    @model_validator(mode="after")
    def check_prices(self) -> "TripPackageInputSchema":
        if self.original_price_inr is not None and self.original_price_inr <= self.price_inr:
            raise ValueError("A package's originalPriceInr must be greater than its priceInr.")
        if self.advance_amount_inr is not None and self.advance_amount_inr >= self.price_inr:
            raise ValueError("A package's advanceAmountInr must be less than its priceInr.")
        return self


class TripPackageSchema(TripPackageInputSchema):
    """A stored package; always carries its stable `id`."""

    id: str = Field(min_length=1, max_length=40, pattern=_PACKAGE_ID_PATTERN)


def _assign_stable_ids[T: TripPackageInputSchema | GearItemInputSchema](
    items: list[T] | None, prefix: str, label: str
) -> list[T] | None:
    """Give new rows an id and reject duplicates, so bookings can reference them later."""
    seen: set[str] = set()
    for item in items or []:
        if item.id is None:
            item.id = f"{prefix}-{secrets.token_hex(4)}"
        if item.id in seen:
            raise ValueError(f"{label} id '{item.id}' is used more than once.")
        seen.add(item.id)
    return items


def with_package_ids(
    packages: list[TripPackageInputSchema] | None,
) -> list[TripPackageInputSchema] | None:
    return _assign_stable_ids(packages, "pkg", "Package")


MAX_GEAR_ITEMS = 20


class GearItemInputSchema(CamelModel):
    """One rate-card row: gear a traveller can rent and/or buy. Omit `id` for new rows."""

    id: str | None = Field(default=None, min_length=1, max_length=40, pattern=_PACKAGE_ID_PATTERN)
    name: str = Field(min_length=1, max_length=80)
    # Per unit for the whole trip; at least one of the two must be set.
    rent_price_inr: int | None = Field(default=None, ge=1)
    buy_price_inr: int | None = Field(default=None, ge=1)
    notes: str | None = Field(default=None, max_length=200)

    @field_validator("name", "notes", mode="before")
    @classmethod
    def strip_text(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip() or None
        return value

    @model_validator(mode="after")
    def check_prices(self) -> "GearItemInputSchema":
        if self.rent_price_inr is None and self.buy_price_inr is None:
            raise ValueError("A gear item needs a rent price, a buy price, or both.")
        return self


class GearItemSchema(GearItemInputSchema):
    """A stored gear item; always carries its stable `id`."""

    id: str = Field(min_length=1, max_length=40, pattern=_PACKAGE_ID_PATTERN)


GearMode = Literal["RENT", "BUY"]
MAX_GEAR_QUANTITY = 20


class GearSelectionSchema(CamelModel):
    """A traveller's request for one gear item, e.g. rent 2 trekking poles."""

    item_id: str = Field(min_length=1, max_length=40)
    mode: GearMode
    quantity: int = Field(ge=1, le=MAX_GEAR_QUANTITY)


def check_unique_gear_lines(
    selections: list[GearSelectionSchema],
) -> list[GearSelectionSchema]:
    keys = [(s.item_id, s.mode) for s in selections]
    if len(keys) != len(set(keys)):
        raise ValueError("Each gear item may appear once per mode; combine the quantities.")
    return selections


class GearAddonSchema(CamelModel):
    """A gear add-on as priced by the server and stored on the booking."""

    item_id: str
    name: str
    mode: GearMode
    quantity: int
    unit_price_inr: int
    line_total_inr: int


def with_gear_ids(
    items: list[GearItemInputSchema] | None,
) -> list[GearItemInputSchema] | None:
    return _assign_stable_ids(items, "gear", "Gear item")


class PickupPointSchema(CamelModel):
    name: str
    time: str
    location: str | None = None
    # Optional meeting-point coordinates for calendar invites and maps; both or neither.
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)

    @model_validator(mode="after")
    def coordinates_in_pairs(self) -> "PickupPointSchema":
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("Set both latitude and longitude for a pickup point, or neither.")
        return self


class AvailabilityVersionSchema(CamelModel):
    version: str


class TripDetailSchema(TripSummarySchema):
    # Send this to `/availability` to be told when seats or prices change.
    availability_version: str | None = None
    description: str | None = None
    # Automatic discount for bookings with at least this many seats, if configured.
    group_discount_min_seats: int | None = None
    group_discount_percent: int | None = None
    gallery_images: list[GalleryImageSchema]
    itinerary: list[PublicItineraryDaySchema]
    # Admin toggle: draw the Elevation & Distance Profile from the itinerary figures.
    show_elevation_profile: bool = False
    # Trail status badge (label comes from site settings) and admin note.
    trail_condition: Literal["CLEAR", "SNOW_COVERED", "MONSOON_LUSH", "PERMIT_LIMITED"] | None = (
        None
    )
    trail_status_note: str | None = None
    # True when base-camp coordinates are set, so the page can ask for the forecast.
    has_weather_location: bool = False
    inclusions: list[str]
    exclusions: list[str]
    diet_options: list[str] = Field(default_factory=list)
    best_seasons: list[str] = Field(default_factory=list)
    pickup_points: list[PickupPointSchema]
    # e.g. "6:30 AM at Prince Chowk, near Dehradun Railway Station".
    reporting_time_label: str | None = None
    # Optional Malayalam itinerary & inclusions summary for bilingual sharing.
    malayalam_summary: str | None = None
    packing_list: list[PackingCategorySchema] = Field(default_factory=list)
    how_to_reach: HowToReachSchema | None = None
    cancellation_policy: str | None = None
    # Price tiers; when present a booking must choose one and it sets the per-seat price.
    packages: list[TripPackageSchema] = Field(default_factory=list)
    # Optional rate card of gear to rent or buy as checkout add-ons.
    gear_items: list[GearItemSchema] = Field(default_factory=list)
    seo_title: str | None = None
    seo_description: str | None = None
    seo_image_url: str | None = None
    seo_noindex: bool = False
    batches: list[BatchAvailabilitySchema]



class WeatherNowSchema(CamelModel):
    temperature_c: float
    # WMO weather interpretation code mapped from MET Norway symbol codes.
    weather_code: int
    wind_kph: float | None = None


class WeatherDaySchema(CamelModel):
    date: date
    weather_code: int
    max_c: float
    min_c: float
    precipitation_chance: int | None = None
    precipitation_mm: float | None = None


class TripWeatherSchema(CamelModel):
    """Base-camp forecast for one trip; `available` is false whenever it cannot be shown."""

    available: bool
    current: WeatherNowSchema | None = None
    daily: list[WeatherDaySchema] = Field(default_factory=list)
    fetched_at: datetime | None = None
    updated_at: datetime | None = None
    location_name: str | None = None
    location_elevation_m: int | None = None
    source_name: str | None = None
    source_url: str | None = None
    license_name: str | None = None
    license_url: str | None = None
