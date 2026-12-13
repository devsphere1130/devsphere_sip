from django.urls import path

from .authentication import PortalLogin, PortalRefresh
from .masters import CategoryBackup, CategoryView
from .views import (
    AccountDetail, AccountList, ExtractionQualityView, ExtractionView, FileItemView, FileView, GoalAssignmentView, GoalInvestmentsView, ImportView, InvestmentTransactionsView, MemberView, RecordView,
    SessionView, WorkspaceView,
)
from .valuations import HoldingValuations


urlpatterns = [
    path('login/', PortalLogin.as_view()),
    path('refresh/', PortalRefresh.as_view()),
    path('session/', SessionView.as_view()),
    path('accounts/', AccountList.as_view()),
    path('accounts/<int:account_id>/', AccountDetail.as_view()),
    path('accounts/<int:account_id>/members/', MemberView.as_view()),
    path('accounts/<int:account_id>/members/<int:member_id>/', MemberView.as_view()),
    path('workspace/', WorkspaceView.as_view()),
    path('holding-valuations/', HoldingValuations.as_view()),
    path('accounts/<int:account_id>/holding-valuations/', HoldingValuations.as_view()),
    path('accounts/<int:account_id>/workspace/', WorkspaceView.as_view()),
    path('categories/', CategoryView.as_view()),
    path('categories/backup/', CategoryBackup.as_view()),
    path('categories/<int:category_id>/', CategoryView.as_view()),
    path('records/<str:kind>/', RecordView.as_view()),
    path('records/<str:kind>/<int:record_id>/', RecordView.as_view()),
    path('records/goal/<int:record_id>/investments/', GoalInvestmentsView.as_view()),
    path('accounts/<int:account_id>/records/goal/<int:record_id>/investments/', GoalInvestmentsView.as_view()),
    path('records/goal/<int:record_id>/investments/<int:investment_id>/', GoalAssignmentView.as_view()),
    path('accounts/<int:account_id>/records/goal/<int:record_id>/investments/<int:investment_id>/', GoalAssignmentView.as_view()),
    path('records/investment/<int:record_id>/transactions/', InvestmentTransactionsView.as_view()),
    path('records/investment/<int:record_id>/transactions/<int:transaction_id>/', InvestmentTransactionsView.as_view()),
    path('accounts/<int:account_id>/records/investment/<int:record_id>/transactions/', InvestmentTransactionsView.as_view()),
    path('accounts/<int:account_id>/records/investment/<int:record_id>/transactions/<int:transaction_id>/',
         InvestmentTransactionsView.as_view()),
    path('accounts/<int:account_id>/records/<str:kind>/', RecordView.as_view()),
    path('accounts/<int:account_id>/records/<str:kind>/<int:record_id>/', RecordView.as_view()),
    path('files/', FileView.as_view()),
    path('files/<int:file_id>/', FileItemView.as_view()),
    path('accounts/<int:account_id>/files/', FileView.as_view()),
    path('accounts/<int:account_id>/files/<int:file_id>/', FileItemView.as_view()),
    path('extractions/', ExtractionView.as_view()),
    path('extraction-quality/', ExtractionQualityView.as_view()),
    path('accounts/<int:account_id>/extractions/', ExtractionView.as_view()),
    path('imports/<str:kind>/', ImportView.as_view()),
    path('accounts/<int:account_id>/imports/<str:kind>/', ImportView.as_view()),
]
