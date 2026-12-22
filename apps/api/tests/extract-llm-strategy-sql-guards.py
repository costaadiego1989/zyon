"""Project actual SQL guard statements over an identified Prisma schema.

This is explicitly not a replay of the full historical table migrations.
PostgreSQL's parser selects statements and preserves their original UTF-8 bytes.
"""
import hashlib
import json
from pathlib import Path
import sys
from importlib.metadata import version

# Maintainer regeneration only: python -m pip install pglast==8.9.
# The release runner consumes the recorded byte offsets, with no Python dependency.
assert version('pglast') == '8.9'
from pglast import ast, parse_sql

repo = Path(__file__).resolve().parents[3]
root = repo / 'apps/api/prisma/migrations'
assert len(sys.argv) == 2, 'explicit_new_output_path_required'
objects = {}
sources = []
drops = []
unsupported = []

def names(values):
    return tuple(value.sval for value in values)

def qualified(values):
    value = names(values)
    assert len(value) in (1, 2)
    return value if len(value) == 2 else ('public', value[0])

def relation(value):
    return (value.schemaname or 'public', value.relname)

for directory in sorted(root.iterdir()):
    path = directory / 'migration.sql'
    if not path.is_file() or directory.name in ('20261201130000_strategy_semantic_review_budget', '20261215150000_sales_rotation','20261215180000_knowledge_test_quota','20261217190000_story_drafts',
    '20261221000100_checkout_conversion',
    '20261221100000_sales_journeys',
    '20261221110000_sales_journey_retention',
    '20261221120000_journey_referrals',
    '20261221130000_journey_ad_evidence',
    '20261221140000_recovery_template_steps',
    '20261221235000_recovery_schedule'):
        continue
    data = path.read_bytes()
    sources.append({'migration': directory.name, 'sha256': hashlib.sha256(data).hexdigest()})
    for raw in parse_sql(data.decode('utf-8')):
        node = raw.stmt
        if isinstance(node, ast.CreateFunctionStmt):
            # All overload signatures are represented explicitly, never merged
            # by matching words in the function's body.
            args = tuple(names(p.argType.names) for p in (node.parameters or ()))
            key = ('function', qualified(node.funcname), args)
        elif isinstance(node, ast.CreateTrigStmt):
            key = ('trigger', relation(node.relation), node.trigname)
        elif isinstance(node, ast.ViewStmt):
            key = ('view', relation(node.view))
        elif isinstance(node, ast.AlterTableStmt):
            # Prisma does not express this pre-existing native state constraint.
            # Keep the complete authored ADD CHECK statement, not a reconstructed rule.
            if relation(node.relation) != ('public', 'checkout_sessions'):
                continue
            target = 'checkout_session_payment_method_check'
            if any(c.subtype.name == 'AT_DropConstraint' and c.name == target for c in node.cmds):
                objects.pop(('check', relation(node.relation), target), None)
                continue
            matches = [c for c in node.cmds if c.subtype.name == 'AT_AddConstraint'
                       and isinstance(c.def_, ast.Constraint) and c.def_.conname == target]
            if not matches:
                continue
            assert len(node.cmds) == 1 and len(matches) == 1 and matches[0].def_.contype.name == 'CONSTR_CHECK'
            key = ('check', relation(node.relation), target)
        elif isinstance(node, ast.DropStmt):
            kind = node.removeType.name
            if kind == 'OBJECT_FUNCTION':
                for value in node.objects:
                    key = ('function', qualified(value.objname), tuple(names(a.names) for a in (value.objargs or ())))
                    objects.pop(key, None)
                    for trigger_key, item in list(objects.items()):
                        if trigger_key[0] == 'trigger' and item['function'] == list(qualified(value.objname)):
                            del objects[trigger_key]
                    drops.append({'kind': kind, 'migration': directory.name, 'key': key})
            elif kind == 'OBJECT_TRIGGER':
                for value in node.objects:
                    parts = names(value)
                    key = ('trigger', (parts[-3], parts[-2]) if len(parts) == 3 else ('public', parts[-2]), parts[-1])
                    objects.pop(key, None)
                    drops.append({'kind': kind, 'migration': directory.name, 'key': key})
            elif kind == 'OBJECT_VIEW':
                for value in node.objects:
                    parts = names(value)
                    objects.pop(('view', parts if len(parts) == 2 else ('public', parts[0])), None)
            continue
        else:
            continue
        start = raw.stmt_location
        end = start + raw.stmt_len if raw.stmt_len else len(data)
        fragment = data[start:end] + b';\n'
        reparsed = parse_sql(fragment.decode('utf-8'))
        assert len(reparsed) == 1 and type(reparsed[0].stmt) is type(node)
        item = {'kind': key[0], 'identity': key, 'migration': directory.name, 'start': start, 'end': end,
                'sourceSha256': hashlib.sha256(data).hexdigest(), 'sqlSha256': hashlib.sha256(fragment).hexdigest(),
                'sql': fragment.decode('utf-8')}
        if key[0] == 'trigger':
            item['function'] = list(qualified(node.funcname))
        objects[key] = item

result = {'version': 1, 'kind': 'identified_schema_plus_actual_sql_guards_not_historical_replay',
          'parser': 'pglast==8.9', 'sources': sources, 'objects': list(objects.values()), 'drops': drops, 'unsupported': unsupported}
result['baselineRevision'] = '92fa133c68c07c5c9e7194bd99e0264fdc0fd6bc'
result['baselineSchemaSha256'] = hashlib.sha256((repo / 'apps/api/tests/fixtures/llm-strategy/schema-before-review.prisma').read_bytes()).hexdigest()
for item in result['objects']:
    del item['sql']
out = Path(sys.argv[1])
assert not out.exists()
out.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
counts = {kind: sum(item['kind'] == kind for item in result['objects']) for kind in ['function', 'trigger', 'view', 'check']}
print(json.dumps({'sources': len(sources), 'objects': counts, 'output': str(out)}))
