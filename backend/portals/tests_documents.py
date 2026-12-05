"""Phase 1b: folio-level holdings, extraction attempts, evidence and private document storage."""
import hashlib
import shutil
from io import StringIO
import tempfile
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch

from cryptography.fernet import Fernet
from django.contrib.auth.hashers import make_password
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APITestCase

from .models import AuditEvent, Document, ExtractionAttempt, PortalAccount, Record, StoredFile

ALL = ['dashboard', 'mutual', 'insurance', 'upload', 'reports', 'investment',
       'investment_dashboard', 'investment_management', 'investment_goals']


def make_pdf(marker=b'statement', extra=b''):
    return (b'%PDF-1.4\n1 0 obj<</Type /Catalog /Pages 2 0 R>>endobj\n2 0 obj<</Type /Pages /Kids [3 0 R] /Count 1>>endobj\n'
            b'3 0 obj<</Type /Page /Parent 2 0 R>>endobj\n% ' + marker + b'\n' + extra + b'trailer<</Root 1 0 R>>\n%%EOF\n')


class DocumentTests(APITestCase):
    password = 'Example-portal-pass-123'

    @classmethod
    def setUpTestData(cls):
        def account(role, name, email, username, permissions=ALL):
            return PortalAccount.objects.create(role=role, name=name, email=email, username=username,
                                                password=make_password(cls.password), permissions=permissions)
        cls.family = account('family', 'Example Family', 'family@example.test', 'example-family')
        cls.first = cls.family.members.create(name='First Member', relationship='Head')
        cls.second = cls.family.members.create(name='Second Member', relationship='Spouse')
        cls.other_family = account('family', 'Other Family', 'other@example.test', 'other-family')
        cls.other_member = cls.other_family.members.create(name='Other Member', relationship='Head')
        cls.individual = account('client', 'Example Client', 'client@example.test', 'example-client')
        cls.no_upload = account('client', 'No Upload', 'noupload@example.test', 'no-upload', ['dashboard', 'mutual'])

    def setUp(self):
        self.storage_dir = tempfile.mkdtemp(prefix='mns-doc-test-')
        self.addCleanup(shutil.rmtree, self.storage_dir, ignore_errors=True)
        self.settings_override = override_settings(
            DOCUMENT_STORAGE_BACKEND='local', DOCUMENT_STORAGE_DIR=self.storage_dir,
            DOCUMENT_ENCRYPTION_KEY=Fernet.generate_key().decode(), DOCUMENT_RETENTION_DAYS='2555',
        )
        self.settings_override.enable()
        self.addCleanup(self.settings_override.disable)

    def sign_in(self, account):
        role = account.role
        response = self.client.post('/api/portal/login/', {'role': role, 'identifier': account.email, 'password': self.password}, format='json')
        self.assertEqual(response.status_code, 200, response.data)
        self.client.credentials(HTTP_AUTHORIZATION='Bearer ' + response.data['access'])

    def upload(self, data=None, name='statement.pdf', content_type='application/pdf', path='files/', **fields):
        payload = {'kind': 'holding', **fields, 'file': SimpleUploadedFile(name, data if data is not None else make_pdf(), content_type=content_type)}
        return self.client.post('/api/portal/' + path, payload, format='multipart')

    # Secure storage --------------------------------------------------------------------------------------------

    def test_upload_encrypts_at_rest_and_download_returns_the_original(self):
        self.sign_in(self.family)
        pdf = make_pdf(b'unique-statement-text')
        response = self.upload(pdf, member=self.first.id)
        self.assertEqual(response.status_code, 201, response.data)
        stored = StoredFile.objects.get(pk=response.data['id'])
        self.assertEqual((stored.sha256, stored.size, stored.page_count), (hashlib.sha256(pdf).hexdigest(), len(pdf), 1))
        self.assertEqual((stored.member_id, stored.kind, stored.original_name, stored.scan_status), (self.first.id, 'holding', 'statement.pdf', 'heuristic_clean'))
        self.assertEqual(stored.retention_until, timezone.localdate() + timedelta(days=2555))
        on_disk = (Path(self.storage_dir) / stored.storage_key).read_bytes()
        self.assertNotIn(b'%PDF', on_disk)
        self.assertNotIn(b'unique-statement-text', on_disk)
        download = self.client.get(f'/api/portal/files/{stored.id}/')
        self.assertEqual(download.status_code, 200)
        self.assertEqual(download.content, pdf)
        self.assertEqual(download['Cache-Control'], 'no-store')
        self.assertIn('attachment;', download['Content-Disposition'])
        self.assertEqual(list(AuditEvent.objects.filter(stored_file=stored).values_list('action', flat=True)), ['download', 'upload'])

    def test_duplicate_upload_returns_the_existing_file(self):
        self.sign_in(self.family)
        first = self.upload(member=self.first.id)
        second = self.upload(member=self.first.id)
        self.assertEqual((first.status_code, second.status_code), (201, 200))
        self.assertTrue(second.data['duplicate'])
        self.assertEqual(second.data['id'], first.data['id'])
        self.assertEqual(StoredFile.objects.count(), 1)
        # The same file for another family member is that member's own document.
        self.assertEqual(self.upload(member=self.second.id).status_code, 201)

    def test_the_same_pdf_with_a_different_record_kind_keeps_separate_metadata(self):
        self.sign_in(self.individual)
        holding = self.upload()
        policy = self.upload(kind='policy')
        self.assertEqual((holding.status_code, policy.status_code), (201, 201))
        self.assertNotEqual(holding.data['id'], policy.data['id'])
        self.assertEqual(set(StoredFile.objects.values_list('kind', flat=True)), {'holding', 'policy'})

    def test_encrypted_bytes_are_removed_if_metadata_creation_fails(self):
        self.sign_in(self.individual)
        with patch('portals.views.audit', side_effect=RuntimeError('audit unavailable')):
            with self.assertRaises(RuntimeError):
                self.upload()
        self.assertFalse(list(Path(self.storage_dir).rglob('*.bin')))
        self.assertFalse(StoredFile.objects.exists())

    def test_invalid_files_are_refused_and_the_refusal_is_audited(self):
        self.sign_in(self.individual)
        cases = [
            ({'content_type': 'text/plain'}, 'application/pdf'),
            ({'data': b'not a pdf at all %%EOF'}, 'signature'),
            ({'name': 'statement.exe'}, '.pdf'),
            ({'data': b'%PDF-1.4 truncated'}, 'end-of-file'),
            ({'data': make_pdf(extra=b'<</S /JavaScript /JS (app.alert(1))>>\n')}, 'active content'),
            ({'data': b''}, 'empty'),
        ]
        for options, reason in cases:
            with self.subTest(reason=reason):
                response = self.upload(**options)
                self.assertEqual(response.status_code, 400)
                self.assertIn(reason, str(response.data))
        self.assertEqual(StoredFile.objects.count(), 0)
        self.assertEqual(AuditEvent.objects.filter(action='upload_rejected').count(), len(cases))

    @override_settings(DOCUMENT_MAX_BYTES=200)
    def test_oversized_files_are_refused(self):
        self.sign_in(self.individual)
        response = self.upload(make_pdf(b'x' * 500))
        self.assertEqual(response.status_code, 400)
        self.assertIn('larger than', str(response.data))

    def test_owners_and_family_members_cannot_reach_each_others_files(self):
        self.sign_in(self.family)
        family_file = self.upload(member=self.first.id).data['id']
        attempt = self.client.post('/api/portal/extractions/', {
            'kind': 'holding', 'status': 'unsupported', 'member': self.first.id, 'file_name': 'private-cas.pdf',
        }, format='json')
        self.assertEqual(attempt.status_code, 201, attempt.data)
        self.assertEqual(self.upload().status_code, 400)  # a family upload needs a member
        self.sign_in(self.other_family)
        self.assertEqual(self.client.get(f'/api/portal/files/{family_file}/').status_code, 404)
        self.assertEqual(self.client.delete(f'/api/portal/files/{family_file}/').status_code, 404)
        self.assertEqual(self.client.get(f'/api/portal/accounts/{self.family.id}/files/{family_file}/').status_code, 403)
        self.assertEqual(self.upload(member=self.first.id).status_code, 404)  # another family's member
        self.assertEqual(self.client.get('/api/portal/files/').data, [])
        self.assertEqual(self.client.get('/api/portal/extractions/').data, [])
        self.assertEqual(self.client.get(f'/api/portal/accounts/{self.family.id}/extractions/').status_code, 403)
        self.sign_in(self.individual)
        self.assertEqual(self.client.get(f'/api/portal/files/{family_file}/').status_code, 404)
        self.assertEqual(self.upload(member=self.first.id).status_code, 400)  # individuals have no members
        self.assertTrue(StoredFile.objects.filter(pk=family_file, deleted_at__isnull=True).exists())

    def test_clients_without_upload_permission_cannot_store_files(self):
        self.sign_in(self.no_upload)
        self.assertEqual(self.upload().status_code, 403)

    def test_delete_removes_the_encrypted_bytes_and_blocks_retrieval(self):
        self.sign_in(self.individual)
        stored = StoredFile.objects.get(pk=self.upload().data['id'])
        path = Path(self.storage_dir) / stored.storage_key
        self.assertTrue(path.exists())
        self.assertEqual(self.client.delete(f'/api/portal/files/{stored.id}/').status_code, 204)
        self.assertFalse(path.exists())
        self.assertEqual(self.client.get(f'/api/portal/files/{stored.id}/').status_code, 404)
        self.assertTrue(AuditEvent.objects.filter(stored_file=stored, action='delete').exists())

    def test_uploads_are_off_when_storage_is_not_configured_or_on_vercel(self):
        self.sign_in(self.individual)
        self.assertTrue(self.client.get('/api/portal/session/').data['document_storage'])
        with patch.dict('os.environ', {'VERCEL': '1'}):
            self.assertEqual(self.upload().status_code, 503)
        with override_settings(DOCUMENT_STORAGE_BACKEND=''):
            self.assertEqual(self.upload().status_code, 503)
            self.assertFalse(self.client.get('/api/portal/session/').data['document_storage'])
        self.assertEqual(StoredFile.objects.count(), 0)

    def test_retention_purge_deletes_expired_originals(self):
        self.sign_in(self.individual)
        stored = StoredFile.objects.get(pk=self.upload().data['id'])
        StoredFile.objects.filter(pk=stored.pk).update(retention_until=timezone.localdate() - timedelta(days=1))
        call_command('purge_expired_documents', stdout=StringIO())
        stored.refresh_from_db()
        self.assertIsNotNone(stored.deleted_at)
        self.assertFalse((Path(self.storage_dir) / stored.storage_key).exists())
        self.assertTrue(AuditEvent.objects.filter(stored_file=stored, action='retention_purge').exists())

    # Extraction attempts and evidence ---------------------------------------------------------------------------

    def attempt(self, **overrides):
        payload = {
            'kind': 'holding', 'status': 'extracted', 'member': self.first.id, 'file_name': 'cas.pdf',
            'fingerprint': hashlib.sha256(b'cas').hexdigest(), 'schema_version': 'cas-holdings-v2',
            'candidate': {'normalized': [
                {'name': 'Example Fund', 'isin': 'INF846K01CH7', 'folio': '111/1', 'units': 10.5, 'status': 'OK',
                 'evidence': {'units': {'value': 10.5, 'page': 3, 'text': 'Closing Unit Balance: 10.500', 'source': 'detail'}}},
                {'name': 'Example Fund', 'isin': 'INF846K01CH7', 'folio': '222/2', 'units': 4.0, 'status': 'NEEDS_REVIEW',
                 'evidence': {'units': {'value': 4.0, 'page': None, 'text': None, 'source': 'summary'}}},
            ], 'raw': {'sections': [{'isin': 'INF846K01CH7', 'units': 10.5, 'page': 3}]}},
            **overrides,
        }
        return self.client.post('/api/portal/extractions/', payload, format='json')

    def test_failed_extractions_are_recorded_without_creating_records(self):
        self.sign_in(self.family)
        for status in ('failed', 'password_required', 'unsupported'):
            response = self.attempt(status=status, candidate={}, failure_reason='Could not read the PDF.')
            self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(ExtractionAttempt.objects.filter(record_count=0).count(), 3)
        self.assertFalse(Record.objects.exists())
        self.assertFalse(Document.objects.exists())
        self.assertEqual(self.attempt(status='approved').status_code, 400)
        self.assertEqual([row['status'] for row in self.client.get('/api/portal/extractions/').data],
                         ['unsupported', 'password_required', 'failed'])

    def test_evidence_is_kept_separately_and_approval_records_corrections(self):
        self.sign_in(self.family)
        attempt_id = self.attempt().data['id']
        stored_id = self.upload(member=self.first.id).data['id']
        attempt = ExtractionAttempt.objects.get(pk=attempt_id)
        self.assertEqual(attempt.candidate['normalized'][0]['evidence']['units'], {'value': 10.5, 'page': 3, 'text': 'Closing Unit Balance: 10.500', 'source': 'detail'})
        self.assertIsNone(attempt.candidate['normalized'][1]['evidence']['units']['page'])
        rows = [
            {'name': 'Example Fund', 'isin': 'INF846K01CH7', 'folio': '111/1', 'units': 10.75},
            {'name': 'Example Fund', 'isin': 'INF846K01CH7', 'folio': '222/2', 'units': 4.0},
        ]
        base = {'member': self.first.id, 'name': 'cas.pdf', 'fingerprint': hashlib.sha256(b'cas').hexdigest(), 'attempt': attempt_id, 'stored_file': stored_id}
        unconfirmed = self.client.post('/api/portal/imports/holding/', {**base, 'rows': rows}, format='json')
        self.assertEqual(unconfirmed.status_code, 400)
        self.assertIn('needs review', str(unconfirmed.data))
        rows[1]['review_status'] = 'confirmed'
        approved = self.client.post('/api/portal/imports/holding/', {**base, 'rows': rows}, format='json')
        self.assertEqual(approved.status_code, 201, approved.data)
        attempt.refresh_from_db()
        document = Document.objects.get(pk=approved.data['id'])
        self.assertEqual((attempt.status, attempt.document_id, document.stored_file_id), ('approved', document.id, stored_id))
        self.assertEqual(attempt.corrections, [{'row': 0, 'field': 'units', 'extracted': 10.5, 'approved': 10.75}])
        self.assertEqual(Record.objects.filter(document=document).count(), 2)
        self.assertTrue(AuditEvent.objects.filter(action='approve', document=document).exists())
        # Approved candidates cannot be approved again, and another owner's attempt cannot be used.
        again = self.client.post('/api/portal/imports/holding/', {**base, 'fingerprint': hashlib.sha256(b'other').hexdigest(), 'rows': rows}, format='json')
        self.assertEqual(again.status_code, 400)
        self.sign_in(self.other_family)
        other = {**base, 'member': self.other_member.id, 'fingerprint': hashlib.sha256(b'x').hexdigest(), 'stored_file': None}
        self.assertEqual(self.client.post('/api/portal/imports/holding/', {**other, 'rows': rows}, format='json').status_code, 400)

    def test_a_stored_original_cannot_be_linked_to_another_record_kind(self):
        self.sign_in(self.individual)
        stored_id = self.upload().data['id']
        response = self.client.post('/api/portal/extractions/', {
            'kind': 'policy', 'status': 'extracted', 'file_name': 'policy.pdf', 'stored_file': stored_id,
        }, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertIn('different type or category', str(response.data))
        self.assertFalse(ExtractionAttempt.objects.exists())

    # Folio-level holding identity ---------------------------------------------------------------------------------

    def import_rows(self, rows, label):
        return self.client.post('/api/portal/imports/holding/', {
            'member': self.first.id, 'name': f'{label}.pdf', 'fingerprint': hashlib.sha256(label.encode()).hexdigest(), 'rows': rows,
        }, format='json')

    def test_two_genuine_folios_of_one_scheme_are_kept_separately(self):
        self.sign_in(self.family)
        response = self.import_rows([
            {'name': 'Example Fund', 'isin': 'INF846K01CH7', 'folio': '111 / 1', 'units': 10, 'statement_date': '2026-07-31', 'source_page': 46},
            {'name': 'Example Fund', 'isin': 'INF846K01CH7', 'folio': '222/2', 'units': 5},
        ], 'two-folios')
        self.assertEqual(response.status_code, 201, response.data)
        stored = sorted(Record.objects.values_list('data__folio', 'data__units'))
        self.assertEqual(stored, [('111/1', 10.0), ('222/2', 5.0)])
        record = Record.objects.get(data__folio='111/1')
        self.assertEqual((record.data['statement_date'], record.data['source_page']), ('2026-07-31', 46))

    def test_the_same_folio_is_not_imported_twice(self):
        self.sign_in(self.family)
        row = {'name': 'Example Fund', 'isin': 'INF846K01CH7', 'folio': '111/1', 'units': 10}
        self.assertEqual(self.import_rows([row], 'first').status_code, 201)
        self.assertEqual(self.import_rows([{**row, 'units': 12}], 'second').status_code, 400)
        self.assertEqual(self.import_rows([{**row, 'folio': '333/3'}, {**row, 'folio': '333/3'}], 'third').status_code, 400)
        self.assertEqual(self.import_rows([{**row, 'folio': '444/4'}], 'fourth').status_code, 201)

    def test_older_holdings_without_folio_are_not_silently_doubled(self):
        self.sign_in(self.family)
        legacy = self.import_rows([{'name': 'Example Fund', 'isin': 'INF846K01CH7', 'units': 15}], 'legacy')
        self.assertEqual(legacy.status_code, 201)
        response = self.import_rows([{'name': 'Example Fund', 'isin': 'INF846K01CH7', 'folio': '111/1', 'units': 10}], 'folio-level')
        self.assertEqual(response.status_code, 400)
        self.assertIn('has no folio', str(response.data))
        workspace = self.client.get(f'/api/portal/workspace/?module=mutual&member={self.first.id}').data
        self.assertEqual([row['data']['units'] for row in workspace['records']], [15])
