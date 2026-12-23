from django.urls import path
from . import civic_views, volunteer_views
from . import graduation_views as gv
from . import diploma_views, health_check_views, submission_views, ticket_views, tuition_exemption_views, views
from .student_image_views import StudentImageFileView, StudentImagesView
from .insurance_views import InsuranceDetailView, InsuranceEvidenceView, InsuranceImageView
from .external_insurance_views import ExternalInsuranceView, ExternalInsuranceImageView
from .hospital_change_views import HospitalChangeView, HospitalChangeImageView
from .personal_info_views import PersonalInfoView

urlpatterns = [
    path('health-insurance/external/<int:pk>/', ExternalInsuranceView.as_view(), name='api_external_insurance_detail'),
    path('health-insurance/external/<int:pk>/images/<str:field>/', ExternalInsuranceImageView.as_view(), name='api_external_insurance_image'),
    path('health-insurance/registrations/<int:pk>/images/<str:field>/', InsuranceImageView.as_view(), name='api_insurance_image'),
    path('health-insurance/external/', ExternalInsuranceView.as_view(), name='api_external_insurance'),
    path('health-insurance/registrations/<int:pk>/', InsuranceDetailView.as_view(), name='api_insurance_detail'),
    path('health-insurance/registrations/<int:pk>/evidence/<int:evidence_id>/', InsuranceEvidenceView.as_view(), name='api_insurance_evidence'),
    path('health-insurance/hospital-change/', HospitalChangeView.as_view(), name='api_hospital_change'),
    path('health-insurance/hospital-change/<int:pk>/', HospitalChangeView.as_view(), name='api_hospital_change_detail'),
    path('health-insurance/hospital-change/<int:pk>/images/<str:field>/', HospitalChangeImageView.as_view(), name='api_hospital_change_image'),
    # Health check (no auth) — cho monitor / load balancer
    path("health/",              views.HealthView.as_view(),  name="api_health"),

    # Cờ tính năng (no auth) — frontend đọc để ẩn menu/nút tương ứng
    path("features/",            views.FeaturesView.as_view(), name="api_features"),

    # Auth
    path("auth/login/",          views.LoginView.as_view(),   name="api_login"),
    path("auth/logout/",         views.LogoutView.as_view(),  name="api_logout"),
    path("auth/microsoft/start/",    views.MicrosoftStartView.as_view(),
         name="api_microsoft_start"),
    path("auth/microsoft/callback/", views.MicrosoftCallbackView.as_view(),
         name="api_microsoft_callback"),
    path("auth/token/refresh/",  views.HubTokenRefreshView.as_view(), name="api_token_refresh"),

    # Data
    path("dashboard/",  views.DashboardView.as_view(),  name="api_dashboard"),
    path("health-insurance/", views.HealthInsuranceView.as_view(), name="api_health_insurance"),
    path("health-insurance/registrations/", views.InsuranceRegistrationView.as_view(), name="api_health_insurance_registrations"),
    path("requests/",             views.RequestsView.as_view(),          name="api_requests"),
    path("requests/availability/", views.RequestAvailabilityView.as_view(), name="api_request_availability"),
    path("requests/preview/",     views.RequestPreviewView.as_view(),    name="api_request_preview"),
    path("requests/<int:pk>/",          views.RequestDetailView.as_view(),   name="api_request_detail"),
    path("requests/<int:pk>/comments/", views.RequestCommentsView.as_view(), name="api_request_comments"),
    path("requests/<int:pk>/soft-copy/", views.RequestSoftCopyView.as_view(), name="api_request_soft_copy"),
    path("requests/other/form/",      views.OtherRequestFormView.as_view(),      name="api_other_request_form"),
    path("requests/deferment/form/",   views.DefermentRequestFormView.as_view(),   name="api_deferment_request_form"),
    path("requests/thuong-binh/form/", views.ThuongBinhRequestFormView.as_view(),  name="api_thuongbinh_request_form"),
    path("requests/bank-loan/form/",   views.BankLoanRequestFormView.as_view(),    name="api_bankloan_request_form"),
    path("requests/english/form/",     views.EnglishRequestFormView.as_view(),     name="api_english_request_form"),
    path("requests/conduct-score/form/", views.ConductScoreRequestFormView.as_view(), name="api_conduct_request_form"),

    # Nạp giấy tờ trực tiếp — core/direct_submissions.py
    path("submissions/",            submission_views.SubmissionsView.as_view(),       name="api_submissions"),
    path("submissions/form/",       submission_views.SubmissionFormView.as_view(),    name="api_submission_form"),
    path("submissions/<int:pk>/",   submission_views.SubmissionDetailView.as_view(),  name="api_submission_detail"),
    path("submissions/<int:pk>/comments/", submission_views.SubmissionCommentsView.as_view(),
         name="api_submission_comments"),
    path("submissions/<int:pk>/files/<int:file_id>/", submission_views.SubmissionFileView.as_view(),
         name="api_submission_file"),

    # Khai báo thông tin ngoại trú
    path("personal-info/", PersonalInfoView.as_view(), name="api_personal_info"),
    path("offcampus/", views.OffCampusDeclarationView.as_view(), name="api_offcampus"),
    path("offcampus/request-reopen/", views.OffCampusReopenRequestView.as_view(),
         name="api_offcampus_request_reopen"),
    # Khai báo địa chỉ: thay ngoại trú. Vé xin mở lại dùng chung (cùng một khoá "đã khai").
    path("address-declaration/", views.AddressDeclarationView.as_view(),
         name="api_address_declaration"),
    path("address-declaration/request-reopen/", views.OffCampusReopenRequestView.as_view(),
         name="api_address_declaration_request_reopen"),

    # Lễ tốt nghiệp (/le-tot-nghiep) — phiên riêng GraduationToken, xem core/api/graduation_auth.py
    path("graduation/", gv.GraduationInfoView.as_view(), name="api_graduation"),
    path("graduation/verify/ldap/", gv.GraduationVerifyLdapView.as_view(), name="api_graduation_verify_ldap"),
    path("graduation/verify/microsoft/", gv.GraduationVerifyMicrosoftView.as_view(),
         name="api_graduation_verify_microsoft"),
    path("graduation/verify/info/", gv.GraduationVerifyInfoView.as_view(), name="api_graduation_verify_info"),
    path("graduation/me/", gv.GraduationMeView.as_view(), name="api_graduation_me"),
    path("graduation/register/", gv.GraduationRegisterView.as_view(), name="api_graduation_register"),
    path("graduation/photo/", gv.GraduationPhotoView.as_view(), name="api_graduation_photo"),
    path("graduation/cancel/", gv.GraduationCancelView.as_view(), name="api_graduation_cancel"),
    path("graduation/bank/", gv.GraduationBankView.as_view(), name="api_graduation_bank"),
    path("graduation/receipt/", gv.GraduationReceiptView.as_view(), name="api_graduation_receipt"),

    # Khám sức khỏe định kỳ
    path("health-check/", health_check_views.HealthCheckView.as_view(), name="api_health_check"),
    path("health-check/evidence/", health_check_views.HealthCheckEvidenceView.as_view(),
         name="api_health_check_evidence"),
    path("health-check/evidence/<int:index>/", health_check_views.HealthCheckEvidenceFileView.as_view(),
         name="api_health_check_evidence_file"),
    path("health-check/register/", health_check_views.HealthCheckRegisterView.as_view(),
         name="api_health_check_register"),
    path("health-check/citizen-id/", health_check_views.HealthCheckCitizenIdView.as_view(),
         name="api_health_check_citizen_id"),
    path("health-check/cancel/", health_check_views.HealthCheckCancelView.as_view(),
         name="api_health_check_cancel"),

    # Sinh hoạt công dân — core/civic.py
    path("civic/", civic_views.CivicOverviewView.as_view(), name="api_civic"),
    path("civic/sessions/<int:pk>/", civic_views.CivicSessionDetailView.as_view(), name="api_civic_session"),
    path("civic/sessions/<int:pk>/register/", civic_views.CivicRegisterView.as_view(), name="api_civic_register"),
    path("civic/sessions/<int:pk>/cancel/", civic_views.CivicCancelView.as_view(), name="api_civic_cancel"),
    path("civic/sessions/<int:pk>/quiz/<str:zid>/", civic_views.CivicQuizView.as_view(), name="api_civic_quiz"),
    path("civic/sessions/<int:pk>/quiz/<str:zid>/start/", civic_views.CivicQuizStartView.as_view(), name="api_civic_quiz_start"),
    path("civic/sessions/<int:pk>/evidence/", civic_views.CivicEvidenceView.as_view(), name="api_civic_evidence"),
    path("civic/sessions/<int:pk>/media/", civic_views.CivicMediaView.as_view(), name="api_civic_media"),
    path("public/civic-sessions/<int:pk>/", civic_views.PublicCivicSessionView.as_view(), name="api_public_civic_session"),
    # Sự kiện phòng CTSV — core/volunteer_events.py
    path("volunteer-events/", volunteer_views.VolunteerEventListView.as_view(), name="api_volunteer_events"),
    path("volunteer-events/<int:pk>/", volunteer_views.VolunteerEventDetailView.as_view(), name="api_volunteer_event"),
    path("volunteer-events/<int:pk>/register/", volunteer_views.VolunteerRegisterView.as_view(), name="api_volunteer_register"),
    path("volunteer-events/<int:pk>/cancel/", volunteer_views.VolunteerCancelView.as_view(), name="api_volunteer_cancel"),
    path("volunteer-events/<int:pk>/cancel-request/", volunteer_views.VolunteerCancelRequestView.as_view(),
         name="api_volunteer_cancel_request"),
    path("volunteer-events/<int:pk>/report/", volunteer_views.VolunteerReportView.as_view(), name="api_volunteer_report"),
    path("volunteer-events/<int:pk>/proof/", volunteer_views.VolunteerProofView.as_view(), name="api_volunteer_proof"),
    path("volunteer-events/<int:pk>/media/", volunteer_views.VolunteerMediaView.as_view(), name="api_volunteer_media"),
    # Công khai (link / QR chia sẻ) — không cần đăng nhập, chỉ sự kiện đã công bố, không có câu hỏi.
    path("public/volunteer-events/<int:pk>/", volunteer_views.PublicVolunteerEventView.as_view(), name="api_public_volunteer_event"),
    path("short-links/<str:slug>/", volunteer_views.ShortLinkView.as_view(), name="api_short_link"),
    path("public/volunteer-events/<int:pk>/cover/", volunteer_views.PublicVolunteerCoverView.as_view(), name="api_public_volunteer_cover"),

    # Nộp bằng tốt nghiệp THPT — core/diploma.py
    path("diploma/", diploma_views.DiplomaView.as_view(), name="api_diploma"),
    path("diploma/files/<str:field>/", diploma_views.DiplomaFileView.as_view(), name="api_diploma_file"),

    # Miễn giảm học phí (FEATURE_TUITION_WAIVER)
    path("tuition-exemption/", tuition_exemption_views.TuitionExemptionView.as_view(),
         name="api_tuition_exemption"),
    path("tuition-exemption/applications/<int:pk>/",
         tuition_exemption_views.TuitionExemptionDetailView.as_view(),
         name="api_tuition_exemption_detail"),
    path("tuition-exemption/applications/<int:pk>/supplement/",
         tuition_exemption_views.TuitionExemptionSupplementView.as_view(),
         name="api_tuition_exemption_supplement"),
    path("tuition-exemption/applications/<int:pk>/documents/<int:document_id>/",
         tuition_exemption_views.TuitionExemptionDocumentView.as_view(),
         name="api_tuition_exemption_document"),

    # Hỏi đáp (ticket) — core/tickets.py
    path("tickets/",                 ticket_views.TicketsView.as_view(),       name="api_tickets"),
    path("tickets/topics/",          ticket_views.TicketTopicsView.as_view(),  name="api_ticket_topics"),
    path("tickets/unread/",          ticket_views.TicketUnreadView.as_view(),  name="api_ticket_unread"),
    path("tickets/<int:pk>/",        ticket_views.TicketDetailView.as_view(),  name="api_ticket_detail"),
    path("tickets/<int:pk>/messages/", ticket_views.TicketMessagesView.as_view(), name="api_ticket_messages"),
    path("tickets/<int:pk>/close/",  ticket_views.TicketCloseView.as_view(),   name="api_ticket_close"),
    path("tickets/<int:pk>/attachments/<int:att_id>/", ticket_views.TicketAttachmentView.as_view(),
         name="api_ticket_attachment"),

    # Kho ảnh cố định của SV (CCCD, thẻ BHYT, ảnh thẻ, avatar) — core/student_images.py
    path("student-images/",               StudentImagesView.as_view(),    name="api_student_images"),
    path("student-images/<int:pk>/file/", StudentImageFileView.as_view(), name="api_student_image_file"),

    # Danh mục đơn vị hành chính (2025)
    path("locations/provinces/",  views.ProvinceListView.as_view(),  name="api_provinces"),
    path("locations/wards/",      views.WardListView.as_view(),      name="api_wards"),
    path("locations/ethnicities/", views.EthnicityListView.as_view(), name="api_ethnicities"),
    path("hospitals/",            views.HospitalListView.as_view(),  name="api_hospitals"),
]
