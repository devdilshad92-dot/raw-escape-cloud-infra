"""Pydantic v2 schemas for invoicing settings, invoices, receipts, search, and GST reports."""

import re
import uuid
from datetime import date, datetime
from typing import Any, Literal

from pydantic import Field, field_validator, model_validator

from app.core.gst import GST_STATES, SAC_PATTERN, PricingMethod, validate_gstin
from app.core.url_safety import validate_link
from app.schemas.public import CamelModel

_PREFIX_RE = re.compile(r"^[A-Z0-9](?:[A-Z0-9-]{0,4}[A-Z0-9])$")

BillingKindLiteral = Literal["INVOICE", "PAYMENT_RECEIPT", "REFUND_RECEIPT"]
BillingStateLiteral = Literal["DRAFT", "ISSUED", "VOID"]
PaymentStatusLiteral = Literal["UNPAID", "PARTIALLY_PAID", "PAID", "PARTIALLY_REFUNDED", "REFUNDED"]
TaxTreatmentLiteral = Literal["GST", "NON_GST"]


def _blank_to_none(value: object) -> object:
    if isinstance(value, str):
        return value.strip() or None
    return value


class GstConfig(CamelModel):
    enabled: bool = False
    legal_name: str | None = Field(default=None, max_length=200)
    gstin: str | None = Field(default=None, max_length=15)
    registered_address: str | None = Field(default=None, max_length=500)
    registration_state: str | None = Field(default=None, max_length=2)
    effective_date: date | None = None
    sac_code: str | None = Field(default=None, max_length=8)
    rate_bps: int | None = None
    pricing_method: PricingMethod | None = None
    tax_treatment_confirmed: bool = False
    tax_treatment_confirmed_note: str | None = Field(default=None, max_length=500)

    @field_validator(
        "legal_name",
        "gstin",
        "registered_address",
        "registration_state",
        "sac_code",
        "tax_treatment_confirmed_note",
        mode="before",
    )
    @classmethod
    def _clean_text(cls, value: object) -> object:
        return _blank_to_none(value)

    @model_validator(mode="after")
    def _validate_gst_settings(self) -> "GstConfig":
        if self.tax_treatment_confirmed and not self.enabled:
            raise ValueError("taxTreatmentConfirmed requires GST to be enabled.")
        if self.tax_treatment_confirmed and not self.tax_treatment_confirmed_note:
            raise ValueError(
                "Add a confirmation note (who confirmed the tax treatment) before confirming."
            )
        if not self.enabled:
            return self

        missing: list[str] = []
        if not self.legal_name:
            missing.append("legalName")
        if not self.gstin:
            missing.append("gstin")
        if not self.registered_address:
            missing.append("registeredAddress")
        if not self.registration_state:
            missing.append("registrationState")
        if self.effective_date is None:
            missing.append("effectiveDate")
        if not self.sac_code:
            missing.append("sacCode")
        if self.rate_bps is None:
            missing.append("rateBps")
        if self.pricing_method is None:
            missing.append("pricingMethod")
        if missing:
            raise ValueError(f"Missing required GST fields: {', '.join(missing)}.")

        assert self.registration_state is not None
        assert self.gstin is not None
        assert self.sac_code is not None
        assert self.rate_bps is not None

        if self.registration_state not in GST_STATES:
            raise ValueError("registrationState must be a valid 2-digit GST state code.")
        self.gstin = validate_gstin(self.gstin, expected_state=self.registration_state)
        if not SAC_PATTERN.match(self.sac_code):
            raise ValueError("sacCode must be 4 to 8 digits.")
        if not (1 <= self.rate_bps <= 4000):
            raise ValueError("rateBps must be between 1 and 4000 (0.01% to 40%).")
        return self


class BillingImageResponse(CamelModel):
    id: uuid.UUID
    kind: str
    data_uri: str


class InvoicingConfig(CamelModel):
    business_name: str | None = Field(default=None, max_length=200)
    business_address: str | None = Field(default=None, max_length=500)
    business_email: str | None = Field(default=None, max_length=255)
    business_phone: str | None = Field(default=None, max_length=40)
    logo_url: str | None = Field(default=None, max_length=500)
    invoice_prefix: str = "RE-INV"
    receipt_prefix: str = "RE-RCP"
    invoice_footer: str | None = Field(default=None, max_length=500)
    terms: str | None = Field(default=None, max_length=2000)
    payment_instructions: str | None = Field(default=None, max_length=1000)
    # Printed on documents issued from now on; see BillingImage.
    signature_image_id: uuid.UUID | None = None
    stamp_image_id: uuid.UUID | None = None
    signatory_name: str | None = Field(default=None, max_length=120)
    signatory_title: str | None = Field(default=None, max_length=120)
    gst: GstConfig = Field(default_factory=GstConfig)

    @field_validator(
        "business_name",
        "business_address",
        "business_email",
        "business_phone",
        "logo_url",
        "invoice_footer",
        "terms",
        "payment_instructions",
        "signatory_name",
        "signatory_title",
        mode="before",
    )
    @classmethod
    def _clean_optional(cls, value: object) -> object:
        return _blank_to_none(value)

    @field_validator("invoice_prefix", "receipt_prefix", mode="before")
    @classmethod
    def _strip_prefix(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("invoice_prefix", "receipt_prefix")
    @classmethod
    def _validate_prefix(cls, value: str) -> str:
        if not _PREFIX_RE.match(value):
            raise ValueError(
                "Prefix must be 2 to 6 characters using uppercase A-Z, 0-9, and inner '-'."
            )
        return value

    @field_validator("logo_url")
    @classmethod
    def _validate_logo_url(cls, value: str | None) -> str | None:
        return validate_link(value, allow_relative=True, field_label="Logo URL") or None

    @model_validator(mode="after")
    def _prefixes_must_differ(self) -> "InvoicingConfig":
        if self.invoice_prefix == self.receipt_prefix:
            raise ValueError("invoicePrefix and receiptPrefix must be different.")
        return self


class GstStateOption(CamelModel):
    code: str
    name: str
    is_utgst: bool = False


class BillingMetaResponse(CamelModel):
    invoice_prefix: str
    receipt_prefix: str
    gst_enabled: bool
    gst_active: bool
    registration_state: str | None = None
    states: list[GstStateOption] = Field(default_factory=list)


class InvoiceOptionsMixin(CamelModel):
    place_of_supply: str | None = Field(default=None, max_length=2)
    customer_gstin: str | None = Field(default=None, max_length=15)
    customer_legal_name: str | None = Field(default=None, max_length=200)
    customer_address: str | None = Field(default=None, max_length=500)
    tax_treatment: TaxTreatmentLiteral | None = None
    tax_note: str | None = Field(default=None, max_length=500)

    @field_validator(
        "place_of_supply",
        "customer_gstin",
        "customer_legal_name",
        "customer_address",
        "tax_note",
        mode="before",
    )
    @classmethod
    def _clean_text(cls, value: object) -> object:
        return _blank_to_none(value)


class InvoiceIssueRequest(InvoiceOptionsMixin):
    as_draft: bool = False


class DocumentVoidRequest(CamelModel):
    reason: str = Field(min_length=5, max_length=300)

    @field_validator("reason", mode="before")
    @classmethod
    def _strip_reason(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class DocumentCorrectRequest(InvoiceOptionsMixin):
    reason: str = Field(min_length=5, max_length=300)

    @field_validator("reason", mode="before")
    @classmethod
    def _strip_reason(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class BillingDocumentSearchRequest(CamelModel):
    q: str | None = Field(default=None, max_length=120)
    kind: BillingKindLiteral | None = None
    state: BillingStateLiteral | None = None
    payment_status: PaymentStatusLiteral | None = None
    date_from: date | None = None
    date_to: date | None = None
    trip_id: uuid.UUID | None = None
    batch_id: uuid.UUID | None = None
    booking_id: uuid.UUID | None = None
    page: int = Field(default=1, ge=1)
    page_size: int = Field(default=25, ge=1, le=100)

    @field_validator("q", mode="before")
    @classmethod
    def _clean_q(cls, value: object) -> object:
        return _blank_to_none(value)


class BillingDocumentItem(CamelModel):
    id: uuid.UUID
    kind: str
    state: str
    number: str | None = None
    fy_start_year: int | None = None
    booking_id: uuid.UUID
    payment_id: uuid.UUID | None = None
    refund_id: uuid.UUID | None = None
    amount_paise: int
    taxable_paise: int = 0
    cgst_paise: int = 0
    sgst_paise: int = 0
    igst_paise: int = 0
    is_gst: bool = False
    issue_date: date | None = None
    issued_at: datetime | None = None
    void_reason: str | None = None
    voided_at: datetime | None = None
    replaces_document_id: uuid.UUID | None = None
    replaces_number: str | None = None
    replaced_by_number: str | None = None
    is_shared: bool = False
    share_expires_at: datetime | None = None
    created_at: datetime
    # Joined metadata
    booking_reference: str
    customer_name: str
    trip_title: str
    batch_code: str
    payment_status: PaymentStatusLiteral
    is_outdated: bool = False


class BillingSearchSummary(CamelModel):
    invoiced_paise: int = 0
    received_paise: int = 0
    refunded_paise: int = 0
    tax_paise: int = 0


class BillingSearchResponse(CamelModel):
    items: list[BillingDocumentItem]
    total: int
    page: int
    page_size: int
    summary: BillingSearchSummary


class BillingPaymentHistoryRow(CamelModel):
    id: uuid.UUID
    purpose: str
    method: str
    reference: str
    amount_paise: int
    captured_at: datetime | None = None


class BillingRefundHistoryRow(CamelModel):
    id: uuid.UUID
    payment_id: uuid.UUID
    reference: str | None = None
    reason: str | None = None
    amount_paise: int
    processed_at: datetime | None = None


class BillingAuditHistoryRow(CamelModel):
    action: str
    at: datetime
    admin_name: str | None = None
    reason: str | None = None


class BillingDocumentDetailResponse(CamelModel):
    item: BillingDocumentItem
    snapshot: dict[str, Any] | None = None
    payments: list[BillingPaymentHistoryRow]
    refunds: list[BillingRefundHistoryRow]
    audit_history: list[BillingAuditHistoryRow]


class BookingEligiblePayment(CamelModel):
    id: uuid.UUID
    purpose: str
    method: str
    reference: str
    amount_paise: int
    captured_at: datetime | None = None
    live_document_id: uuid.UUID | None = None


class BookingEligibleRefund(CamelModel):
    id: uuid.UUID
    payment_id: uuid.UUID
    reference: str | None = None
    reason: str | None = None
    amount_paise: int
    processed_at: datetime | None = None
    live_document_id: uuid.UUID | None = None


class BookingDocumentsResponse(CamelModel):
    documents: list[BillingDocumentItem]
    payments: list[BookingEligiblePayment]
    refunds: list[BookingEligibleRefund]
    can_invoice: bool
    cannot_invoice_reason: str | None = None


class DocumentShareResponse(CamelModel):
    path: str
    expires_at: datetime


class DocumentOpenRequest(CamelModel):
    token: str = Field(min_length=16, max_length=200)

    @field_validator("token", mode="before")
    @classmethod
    def _strip_token(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class GstReportRequest(CamelModel):
    date_from: date
    date_to: date

    @model_validator(mode="after")
    def _check_order(self) -> "GstReportRequest":
        if self.date_to < self.date_from:
            raise ValueError("dateTo must be on or after dateFrom.")
        return self


class GstReportRow(CamelModel):
    month: str
    rate_bps: int
    taxable_paise: int
    cgst_paise: int
    sgst_paise: int
    igst_paise: int
    count: int


class GstReportTotals(CamelModel):
    taxable_paise: int = 0
    cgst_paise: int = 0
    sgst_paise: int = 0
    igst_paise: int = 0
    count: int = 0


class GstReportResponse(CamelModel):
    date_from: date
    date_to: date
    totals: GstReportTotals
    rows: list[GstReportRow]
