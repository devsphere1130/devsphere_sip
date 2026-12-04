from django.urls import path

from .views import ClientListCreateView, ClientPlanView, ReportFromAccountView

urlpatterns = [
    path('clients/', ClientListCreateView.as_view(), name='client-list'),
    path('clients/from-account/', ReportFromAccountView.as_view(), name='client-report-from-account'),
    path('clients/<int:pk>/plan/', ClientPlanView.as_view(), name='client-plan'),
]
