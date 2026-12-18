from django.db import models


MODULES = (
    'dashboard', 'mutual', 'insurance', 'upload', 'reports', 'investment',
    'investment_dashboard', 'investment_management', 'investment_goals',
)


class PortalAccount(models.Model):
    class Role(models.TextChoices):
        CLIENT = 'client', 'Client Portal'
        FAMILY = 'family', 'Family Portal'

    name = models.CharField(max_length=160)
    email = models.EmailField()
    username = models.SlugField(max_length=80)
    password = models.CharField(max_length=128)
    role = models.CharField(max_length=10, choices=Role.choices)
    active = models.BooleanField(default=True)
    session_version = models.PositiveIntegerField(default=0)
    permissions = models.JSONField(default=list)
    created_at = models.DateTimeField(auto_now_add=True)
    # Soft delete: the row and all its records stay, but the account is hidden and cannot sign in.
    deleted_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['name', 'id']
        constraints = [
            # Email and username stay unique among live accounts only, so a deleted client's details can be reused.
            models.UniqueConstraint(fields=['email'], condition=models.Q(deleted_at__isnull=True), name='portalaccount_live_email'),
            models.UniqueConstraint(fields=['username'], condition=models.Q(deleted_at__isnull=True), name='portalaccount_live_username'),
        ]


class PortalMember(models.Model):
    account = models.ForeignKey(PortalAccount, related_name='members', on_delete=models.CASCADE)
    name = models.CharField(max_length=160)
    relationship = models.CharField(max_length=30)
    birth_date = models.DateField(null=True, blank=True)
    email = models.EmailField(blank=True)
    phone = models.CharField(max_length=40, blank=True)
    active = models.BooleanField(default=True)

    class Meta:
        ordering = ['id']


class Category(models.Model):
    class Kind(models.TextChoices):
        GOAL = 'goal', 'Goal'
        INVESTMENT = 'investment', 'Investment'

    kind = models.CharField(max_length=12, choices=Kind.choices)
    name = models.CharField(max_length=70)
    normalized_name = models.CharField(max_length=150, editable=False)
    description = models.CharField(max_length=250, blank=True)
    active = models.BooleanField(default=True)
    system = models.BooleanField(default=False)

    class Meta:
        ordering = ['id']
        constraints = [
            models.UniqueConstraint(fields=['kind', 'normalized_name'], name='portal_unique_category'),
        ]

    def save(self, *args, **kwargs):
        self.name = ' '.join(self.name.split())
        self.normalized_name = self.name.casefold()
        return super().save(*args, **kwargs)


class Document(models.Model):
    account = models.ForeignKey(PortalAccount, on_delete=models.CASCADE)
    member = models.ForeignKey(PortalMember, null=True, blank=True, on_delete=models.PROTECT)
    category = models.ForeignKey(Category, null=True, blank=True, on_delete=models.PROTECT)
    kind = models.CharField(max_length=12)
    name = models.CharField(max_length=255)
    fingerprint = models.CharField(max_length=64)
    count = models.PositiveIntegerField()
    created_at = models.DateTimeField(auto_now_add=True)
    # How the browser extracted the rows. The original PDF is never uploaded or stored; these fields describe the
    # extraction only. Blank / null = not recorded (documents imported before this was added, or older clients).
    # The selected type is `kind` + `category`; the imported row count is `count`.
    suggested_type = models.CharField(max_length=20, blank=True, default='')
    suggestion_status = models.CharField(max_length=20, blank=True, default='')
    suggestion_confidence = models.FloatField(null=True, blank=True)
    extraction_method = models.CharField(max_length=10, blank=True, default='')
    extractor_version = models.CharField(max_length=40, blank=True, default='')
    extraction_status = models.CharField(max_length=30, blank=True, default='')
    processed_at = models.DateTimeField(null=True, blank=True)
    extracted_count = models.PositiveIntegerField(null=True, blank=True)
    pages_total = models.PositiveIntegerField(null=True, blank=True)
    pages_read = models.PositiveIntegerField(null=True, blank=True)
    pages_ocr = models.PositiveIntegerField(null=True, blank=True)
    validation_errors = models.JSONField(default=list, blank=True)
    warnings = models.JSONField(default=list, blank=True)
    source_evidence = models.CharField(max_length=20, default='unavailable')
    # The stored original, when the user chose to keep one (Phase 1b). Null for every earlier import.
    stored_file = models.ForeignKey('StoredFile', null=True, blank=True, on_delete=models.SET_NULL, related_name='documents')

    class Meta:
        ordering = ['-created_at', '-id']
        constraints = [
            models.UniqueConstraint(
                fields=['account', 'kind', 'fingerprint'], name='portal_unique_document',
            ),
        ]


class Record(models.Model):
    class Kind(models.TextChoices):
        HOLDING = 'holding', 'Mutual fund holding'
        POLICY = 'policy', 'Insurance policy'
        INVESTMENT = 'investment', 'Investment'
        GOAL = 'goal', 'Financial goal'
        COVERAGE = 'coverage', 'Indicative coverage'

    account = models.ForeignKey(PortalAccount, on_delete=models.CASCADE)
    member = models.ForeignKey(PortalMember, null=True, blank=True, on_delete=models.PROTECT)
    category = models.ForeignKey(Category, null=True, blank=True, on_delete=models.PROTECT)
    document = models.ForeignKey(Document, null=True, blank=True, on_delete=models.PROTECT)
    kind = models.CharField(max_length=12, choices=Kind.choices)
    data = models.JSONField(default=dict)
    assigned_goal = models.ForeignKey(
        'self', null=True, blank=True, on_delete=models.SET_NULL, related_name='assigned_investments',
    )
    updated_at = models.DateTimeField(auto_now=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-updated_at', '-id']
        indexes = [
            models.Index(fields=['account', 'kind', 'member']),
        ]


class InvestmentGoalAssignment(models.Model):
    investment = models.ForeignKey(Record, on_delete=models.CASCADE, related_name='goal_assignment_history')
    goal = models.ForeignKey(Record, on_delete=models.CASCADE, related_name='investment_assignment_history')
    starts_on = models.DateField()
    ends_on = models.DateField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=['investment'], condition=models.Q(ends_on__isnull=True), name='portal_open_investment_goal',
            ),
        ]


class InvestmentStatementValue(models.Model):
    investment = models.ForeignKey(Record, on_delete=models.CASCADE, related_name='statement_values')
    statement_date = models.DateField()
    value = models.DecimalField(max_digits=18, decimal_places=2)
    invested = models.DecimalField(max_digits=18, decimal_places=2, null=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=['investment', 'statement_date'], name='portal_investment_statement_day',
            ),
        ]


class InvestmentTransaction(models.Model):
    """One mutual fund SIP, lumpsum purchase or redemption. Units and amount are stored positive; the type gives
    the direction. Entries dated on or before the investment's statement date are already in its closing units."""

    class Type(models.TextChoices):
        PURCHASE = 'purchase', 'Lumpsum purchase'
        SIP = 'sip', 'SIP'
        REDEMPTION = 'redemption', 'Redemption'

    class Source(models.TextChoices):
        MANUAL = 'manual', 'Manual entry'
        CAS = 'cas', 'CAS import'

    investment = models.ForeignKey(Record, on_delete=models.CASCADE, related_name='transactions')
    date = models.DateField()
    type = models.CharField(max_length=12, choices=Type.choices)
    amount = models.DecimalField(max_digits=18, decimal_places=2)
    units = models.DecimalField(max_digits=20, decimal_places=4)
    nav = models.DecimalField(max_digits=18, decimal_places=4)
    description = models.CharField(max_length=120, blank=True)
    source = models.CharField(max_length=8, choices=Source.choices)
    document = models.ForeignKey(Document, null=True, blank=True, on_delete=models.SET_NULL)
    created_at = models.DateTimeField(auto_now_add=True)

    OUTFLOWS = frozenset({Type.REDEMPTION})

    class Meta:
        ordering = ['date', 'id']
        indexes = [models.Index(fields=['investment', 'date'])]

    @property
    def direction(self):
        return -1 if self.type in self.OUTFLOWS else 1


class StoredFile(models.Model):
    """An original PDF kept in private, encrypted storage. The bytes live in the storage backend, never here."""

    account = models.ForeignKey(PortalAccount, on_delete=models.CASCADE)
    member = models.ForeignKey(PortalMember, null=True, blank=True, on_delete=models.PROTECT)
    category = models.ForeignKey(Category, null=True, blank=True, on_delete=models.PROTECT)
    kind = models.CharField(max_length=12)
    original_name = models.CharField(max_length=255)
    content_type = models.CharField(max_length=60, default='application/pdf')
    size = models.PositiveIntegerField()
    sha256 = models.CharField(max_length=64)
    # Counted from the file's page objects; null when the count cannot be read (compressed object streams).
    page_count = models.PositiveIntegerField(null=True, blank=True)
    storage_backend = models.CharField(max_length=20)
    storage_key = models.CharField(max_length=200, unique=True)
    encrypted = models.BooleanField(default=True)
    # 'heuristic_clean' = passed the built-in active-content checks; no antivirus engine is connected.
    scan_status = models.CharField(max_length=20)
    uploaded_by = models.CharField(max_length=80)
    uploaded_at = models.DateTimeField(auto_now_add=True)
    retention_until = models.DateField(null=True, blank=True)
    deleted_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-uploaded_at', '-id']
        indexes = [models.Index(fields=['account', 'sha256'])]


class ExtractionAttempt(models.Model):
    """Every extraction, successful or not. Candidates stay here, apart from approved Records."""

    class Status(models.TextChoices):
        UPLOADED = 'uploaded', 'Uploaded'
        PROCESSING = 'processing', 'Processing'
        EXTRACTED = 'extracted', 'Extracted'
        NEEDS_REVIEW = 'needs_review', 'Needs review'
        APPROVED = 'approved', 'Approved'
        FAILED = 'failed', 'Failed'
        PASSWORD_REQUIRED = 'password_required', 'Password required'
        UNSUPPORTED = 'unsupported', 'Unsupported'

    account = models.ForeignKey(PortalAccount, on_delete=models.CASCADE)
    member = models.ForeignKey(PortalMember, null=True, blank=True, on_delete=models.PROTECT)
    category = models.ForeignKey(Category, null=True, blank=True, on_delete=models.PROTECT)
    kind = models.CharField(max_length=12)
    status = models.CharField(max_length=20, choices=Status.choices)
    file_name = models.CharField(max_length=255)
    fingerprint = models.CharField(max_length=64, blank=True)
    stored_file = models.ForeignKey(StoredFile, null=True, blank=True, on_delete=models.SET_NULL, related_name='attempts')
    document = models.OneToOneField(Document, null=True, blank=True, on_delete=models.SET_NULL, related_name='attempt')
    extractor_version = models.CharField(max_length=40, blank=True)
    schema_version = models.CharField(max_length=40, blank=True)
    suggested_type = models.CharField(max_length=20, blank=True)
    extraction_method = models.CharField(max_length=10, blank=True)
    pages_total = models.PositiveIntegerField(null=True, blank=True)
    pages_read = models.PositiveIntegerField(null=True, blank=True)
    pages_ocr = models.PositiveIntegerField(null=True, blank=True)
    record_count = models.PositiveIntegerField(default=0)
    # Raw extraction, normalized candidates (with per-field evidence) and statement details, exactly as extracted.
    candidate = models.JSONField(default=dict, blank=True)
    errors = models.JSONField(default=list, blank=True)
    warnings = models.JSONField(default=list, blank=True)
    # Field changes made in review before approval: [{row, field, extracted, approved}].
    corrections = models.JSONField(default=list, blank=True)
    failure_reason = models.CharField(max_length=300, blank=True)
    created_by = models.CharField(max_length=80)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at', '-id']
        indexes = [models.Index(fields=['account', 'status'])]


class AuditEvent(models.Model):
    """Append-only trail of document access and changes."""

    account = models.ForeignKey(PortalAccount, on_delete=models.CASCADE)
    stored_file = models.ForeignKey(StoredFile, null=True, blank=True, on_delete=models.SET_NULL)
    attempt = models.ForeignKey(ExtractionAttempt, null=True, blank=True, on_delete=models.SET_NULL)
    document = models.ForeignKey(Document, null=True, blank=True, on_delete=models.SET_NULL)
    action = models.CharField(max_length=30)
    actor = models.CharField(max_length=80)
    detail = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at', '-id']
