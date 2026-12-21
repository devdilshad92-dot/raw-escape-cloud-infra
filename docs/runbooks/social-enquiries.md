# From social enquiry to group booking

Open **Bookings & Refunds → Leads & Enquiries → Instagram & WhatsApp**.
Operations managers and super admins can use this workflow.

## When the traveller sends a DM

1. Choose Instagram DM or WhatsApp and the trek if known.
2. If you only have a handle, copy the enquiry link into the conversation.
   The link carries the source and optional trek slug. The traveller provides
   their own details. Never send a localhost preview link to a customer.
3. If the traveller already shared a contact number, enter their name and
   number. Add the month and group size if known, then select **Save enquiry**.
   The dashboard searches for that number. Repeat contacts within 24 hours
   keep the original channel. Check the trek and contact before quoting.
4. Assign the enquiry and set the next follow-up. Clear the name or phone
   search and press Search to return to the inbox. Select **All** and a
   **Lead source** for the channel's pipeline, or combine a source with
   **Today** or **Overdue**. The spreadsheet uses the same selection.

The form does not read inboxes or message customers. An incoming bot webhook
is a separate integration. Use the public site origin for customer-facing
links and check a sample link on a phone before sharing it.

## Quote and confirm

Use the lead's quote action to prepare an offer. For a personalised PDF, open
**Trips & Batches → Brochure Studio → Create & customize**. Select a trek,
edit the client and dates, then check **Phone** and **Print preview**.
The phone frame scales the live design. Print preview shows the generated PDF.

Convert the lead to a desk booking and verify the selected departure, group
size and booking source. To import additional names, expand **Import CSV**.
Use the blank template with a single column headed `fullName`. Exclude the
lead, use UTF-8 and put one name on each row. Quote names containing commas.
The import accepts at most 19 additional names within remaining capacity.
Applying the preview replaces existing co-travellers and clears their ID and
birth details. Recheck those fields, the fare and the advance before choosing
**Create Offline Booking**. Applying a CSV alone does not reserve seats.
