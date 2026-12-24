from fastapi import APIRouter

from app.api.routes.admin_analytics import (
    admin_analytics_router,
    admin_brochure_analytics_router,
)
from app.api.routes.admin_auth import admin_auth_router
from app.api.routes.admin_automations import admin_automations_router
from app.api.routes.admin_availability import admin_availability_router
from app.api.routes.admin_billing import admin_billing_router, public_documents_router
from app.api.routes.admin_booking_actions import admin_booking_actions_router
from app.api.routes.admin_cancellations import admin_cancellations_router
from app.api.routes.admin_cms import admin_cms_router
from app.api.routes.admin_customers import admin_customers_router
from app.api.routes.admin_departures import admin_departures_router
from app.api.routes.admin_desk import admin_desk_router
from app.api.routes.admin_field_ops import admin_field_ops_router
from app.api.routes.admin_form_options import admin_form_options_router
from app.api.routes.admin_insights import admin_insights_router
from app.api.routes.admin_locations import admin_locations_router
from app.api.routes.admin_loyalty import admin_loyalty_router
from app.api.routes.admin_messaging import admin_messaging_router, public_marketing_router
from app.api.routes.admin_notifications import admin_notifications_router
from app.api.routes.admin_organizations import admin_organizations_router
from app.api.routes.admin_payment_schedule import admin_payment_schedule_router
from app.api.routes.admin_promo_codes import admin_promo_codes_router
from app.api.routes.admin_quotations import admin_quotations_router
from app.api.routes.admin_reimbursements import admin_reimbursements_router
from app.api.routes.admin_search import admin_search_router
from app.api.routes.admin_seat_holds import admin_seat_holds_router
from app.api.routes.admin_substitutions import admin_substitutions_router
from app.api.routes.admin_tasks import admin_tasks_router
from app.api.routes.admin_team import admin_team_router
from app.api.routes.admin_travel_credits import admin_travel_credits_router
from app.api.routes.admin_trek_templates import admin_trek_templates_router
from app.api.routes.admin_vendors import admin_vendors_router
from app.api.routes.admin_weather import admin_weather_router
from app.api.routes.bookings import bookings_router, pricing_router
from app.api.routes.brochures import (
    admin_brochure_router,
    public_brochure_links_router,
    public_brochure_router,
)
from app.api.routes.certificates import public_certificates_router
from app.api.routes.cms_depth import admin_cms_depth_router, public_cms_depth_router
from app.api.routes.faqs import admin_faqs_router, public_faqs_router
from app.api.routes.handbooks import admin_handbooks_router, public_handbooks_router
from app.api.routes.invitations import public_invitations_router
from app.api.routes.leads import (
    admin_leads_router,
    public_leads_router,
    social_leads_webhook_router,
)
from app.api.routes.media import media_router
from app.api.routes.payments import (
    admin_payments_router,
    public_payments_router,
    webhooks_router,
)
from app.api.routes.portal import admin_change_requests_router, public_portal_router
from app.api.routes.public import public_router
from app.api.routes.questions import admin_questions_router, public_questions_router
from app.api.routes.quotation_links import public_quotations_router
from app.api.routes.share_payments import public_share_payments_router
from app.api.routes.system import status_router
from app.api.routes.waitlist import admin_waitlist_router, public_waitlist_router
from app.api.routes.waitlist_offers import public_waitlist_offers_router
from app.api.routes.waivers import admin_waivers_router, public_waivers_router
from app.api.routes.whatsapp_webhooks import whatsapp_webhook_router

api_router = APIRouter(prefix="/api")
api_router.include_router(admin_analytics_router)
api_router.include_router(admin_brochure_analytics_router)
api_router.include_router(admin_auth_router)
api_router.include_router(admin_automations_router)
api_router.include_router(admin_availability_router)
api_router.include_router(admin_billing_router)
api_router.include_router(admin_booking_actions_router)
api_router.include_router(admin_cancellations_router)
api_router.include_router(admin_waivers_router)
api_router.include_router(public_waivers_router)
api_router.include_router(admin_travel_credits_router)
api_router.include_router(admin_insights_router)
api_router.include_router(admin_change_requests_router)
api_router.include_router(admin_cms_depth_router)
api_router.include_router(admin_cms_router)
api_router.include_router(admin_customers_router)
api_router.include_router(admin_departures_router)
api_router.include_router(admin_desk_router)
api_router.include_router(admin_field_ops_router)
api_router.include_router(admin_form_options_router)
api_router.include_router(admin_locations_router)
api_router.include_router(admin_loyalty_router)
api_router.include_router(admin_messaging_router)
api_router.include_router(admin_notifications_router)
api_router.include_router(admin_reimbursements_router)
api_router.include_router(admin_search_router)
api_router.include_router(admin_seat_holds_router)
api_router.include_router(admin_substitutions_router)
api_router.include_router(admin_organizations_router)
api_router.include_router(admin_payment_schedule_router)
api_router.include_router(admin_tasks_router)
api_router.include_router(admin_team_router)
api_router.include_router(admin_trek_templates_router)
api_router.include_router(admin_vendors_router)
api_router.include_router(admin_weather_router)
api_router.include_router(admin_brochure_router)
api_router.include_router(admin_faqs_router)
api_router.include_router(admin_leads_router)
api_router.include_router(admin_promo_codes_router)
api_router.include_router(admin_quotations_router)
api_router.include_router(admin_questions_router)
api_router.include_router(admin_waitlist_router)
api_router.include_router(admin_payments_router)
api_router.include_router(bookings_router)
api_router.include_router(pricing_router)
api_router.include_router(media_router)
api_router.include_router(public_payments_router)
api_router.include_router(public_router)
api_router.include_router(public_leads_router)
api_router.include_router(public_marketing_router)
api_router.include_router(public_brochure_router)
api_router.include_router(public_brochure_links_router)
api_router.include_router(public_certificates_router)
api_router.include_router(public_handbooks_router)
api_router.include_router(public_invitations_router)
api_router.include_router(admin_handbooks_router)
api_router.include_router(public_cms_depth_router)
api_router.include_router(public_documents_router)
api_router.include_router(public_portal_router)
api_router.include_router(public_questions_router)
api_router.include_router(public_quotations_router)
api_router.include_router(public_share_payments_router)
api_router.include_router(public_faqs_router)
api_router.include_router(public_waitlist_router)
api_router.include_router(public_waitlist_offers_router)
api_router.include_router(status_router)
api_router.include_router(webhooks_router)
api_router.include_router(social_leads_webhook_router)
api_router.include_router(whatsapp_webhook_router)
