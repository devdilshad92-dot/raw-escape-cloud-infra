"""Who may get a follow-up WhatsApp message. Shared by the follow-up list and the message log."""

from app.models import Booking, Customer

# A checkout that ended without payment.
ABANDONED_CHECKOUT_STATUSES = ("EXPIRED", "PAYMENT_FAILED")


def has_opted_out(customer: Customer | None) -> bool:
    """True when the person used the opt-out link: no more nudges, only replies to them."""
    return (
        customer is not None
        and not customer.marketing_consent
        and customer.marketing_consent_source == "OPT_OUT"
    )


def booking_follow_up_block(booking: Booking, customer: Customer | None) -> str | None:
    """Why a booking's traveller may not get a follow-up on WhatsApp, or None when they may.

    ``customer`` is the surviving customer profile, if the booking has one.
    """
    if not booking.whatsapp_opt_in:
        return "Did not agree to WhatsApp messages at checkout. Call or email instead."
    if has_opted_out(customer):
        return "Opted out of promotional messages. Reply only if they contact you."
    return None


def customer_follow_up_block(customer: Customer) -> str | None:
    """Why a customer may not get a marketing follow-up, or None when they may."""
    if customer.merged_into_id is not None or not customer.marketing_consent:
        return "Has not agreed to promotional messages."
    return None
