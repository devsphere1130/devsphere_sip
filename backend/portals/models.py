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
    email = models.EmailField(unique=True)
    username = models.SlugField(max_length=80, unique=True)
    password = models.CharField(max_length=128)
    role = models.CharField(max_length=10, choices=Role.choices)
    active = models.BooleanField(default=True)
    session_version = models.PositiveIntegerField(default=0)
    permissions = models.JSONField(default=list)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['name', 'id']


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
