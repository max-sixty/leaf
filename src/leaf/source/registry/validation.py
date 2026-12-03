"""Complete registry validation orchestration, including the merged, validated and
stamped registry of a layer's packages (`incoming_registry`), and the checks of a
vocabulary's layer facts and the declarations beside its elements."""

import hashlib
import json

import jmespath
from jmespath.exceptions import JMESPathError
from jsonschema.exceptions import SchemaError

from leaf.base.findings import Finding
from leaf.base.schema import LAYER_FACTS, PACKAGE_METADATA_SCHEMA
from leaf.source.registry.contract import (
    RegistryError,
    element_declarations,
    gathering,
    is_element_name,
    leaf_idioms,
    read_registry_declarations,
    registry_error,
    registry_finding,
)
from leaf.source.registry.kernel import answer_kinds
from leaf.source.registry.layer import (
    PACKAGE_METADATA,
    merged_registry,
    stamp_composition,
)
from leaf.source.registry.schema import (
    check_schema,
    json_validator,
    schema_reading,
    unresolved_schema_reference,
    with_leaf_resources,
)
from leaf.source.registry.widgets import (
    validate_widget_relations,
    validate_widget_schemas,
)

# The vocabularies this process has validated, by a digest of their content, oldest
# first. Validation is a pure function of the vocabulary, `source` naming it only in a
# rejection, and every page selecting one layer composes the same one: the suite's
# pages, a site build's examples, and a harness's pages each validated it anew, about a
# tenth of a second apiece for the bundled packages.
_VALIDATED: dict[bytes, None] = {}
_VALIDATED_LIMIT = 16


def validate_registry(registry: dict, source) -> dict:
    """Validate one complete vocabulary, refusing with the first problem in each
    independent unit (`contract.gathering`)."""
    key = hashlib.blake2b(
        json.dumps(registry, sort_keys=True, separators=(",", ":")).encode(),
        digest_size=16,
    ).digest()
    if key in _VALIDATED:
        return registry
    _validate(registry, source)
    _VALIDATED[key] = None
    while len(_VALIDATED) > _VALIDATED_LIMIT:
        _VALIDATED.pop(next(iter(_VALIDATED)), None)
    return registry


def _validate_package_metadata(packages: list) -> None:
    """Validate package-local `$package` metadata on each package's `registry.json`,
    which `merge_layer_declarations` omits from the composed vocabulary."""
    reader = json_validator({"properties": {PACKAGE_METADATA: PACKAGE_METADATA_SCHEMA}})
    findings = []
    for package in packages:
        path = package / "registry.json"
        if not path.is_file():
            continue
        declarations = read_registry_declarations(path) or {}
        if PACKAGE_METADATA not in declarations:
            continue
        if error := min(reader.iter_errors(declarations), key=str, default=None):
            findings.append(
                registry_finding("layer-facts", path, **schema_reading(error))
            )
    if findings:
        raise RegistryError(findings)


def incoming_registry(packages: list) -> dict:
    """The merged registry (`registry.layer.merged_registry`) every reader composes
    from `packages`, validated and stamped."""
    _validate_package_metadata(packages)
    merged, source = merged_registry(packages)
    return stamp_composition(validate_registry(merged, source))


def _validate(registry: dict, path) -> None:
    """The layer facts' shape first, since every later check reads it. Then the
    layer's other facts beside the element declarations, which read nothing of
    each other, and only once every declaration holds alone does each meet the
    others, so a declaration's relations never read another half-validated."""
    check_layer_facts(registry, path)
    declarations = element_declarations(registry)
    with gathering() as unit:
        with unit():
            validate_layer_declarations(registry, path)
        with unit():
            validate_widget_schemas(declarations, path)
            validate_widget_relations(registry, declarations, registry["$data"], path)


def check_layer_facts(registry: dict, path) -> None:
    """Refuse a vocabulary whose shared layer facts depart from `LAYER_FACTS`,
    naming where and how the first departure in each fact does. Each fact is held to
    its own schema, so one that is missing or malformed is named beside every other."""
    findings = []
    for fact, schema in LAYER_FACTS.items():
        reader = json_validator(
            with_leaf_resources({"properties": {fact: schema}, "required": [fact]})
        )
        if error := min(reader.iter_errors(registry), key=str, default=None):
            findings.append(
                registry_finding("layer-facts", path, **schema_reading(error))
            )
    if findings:
        raise RegistryError(findings)


def validate_layer_declarations(registry: dict, path) -> None:
    """What `LAYER_FACTS` cannot say, in a vocabulary whose facts hold it
    (`check_layer_facts`): each name one fact gives another, each `when` and contract
    `schema` a JSON Schema, each `resources` entry JMESPath, and each key that names
    no element one of Leaf's idioms as Leaf declares it (`contract.leaf_idioms`). Each
    event kind's clauses, selector key, the languages and each data contract is
    checked independently, and the refusal names the first problem in each
    (`contract.gathering`)."""
    events = registry["$events"]
    idioms = leaf_idioms()
    with gathering() as unit:
        for key in ("handling", "answering"):
            for kind, clauses in events[key].items():
                with unit():
                    _validate_event_clauses(key, kind, clauses, path)
        for selector, entry in registry.items():
            if selector.startswith("$") or is_element_name(selector):
                continue
            with unit():
                if idioms.get(selector) != entry:
                    raise registry_error(
                        "layer-idiom",
                        path,
                        selector=selector,
                        restates=selector in idioms,
                    )
        with unit():
            _validate_languages(registry["$languages"], path)
        for contract, declaration in registry["$data"]["contracts"].items():
            with unit():
                _validate_data_contract(contract, declaration, path)


def event_clause_advice(declarations: dict, registry: dict, path) -> list[Finding]:
    """Each `$events` clause one layer's `declarations` give for a kind of event, or
    an answer, that the composed `registry` doesn't have: no delivery carries it, and
    a package may be written for a newer Leaf's kind, so it advises the layer's
    author, naming the file `path`."""
    declared = _instructed_kinds(registry)
    events = declarations.get("$events") or {}
    return [
        registry_finding(
            "undeclared-event-kind", path, key=key, kind=kind, declared=declared[key]
        )
        for key in ("handling", "answering")
        for kind in events.get(key) or {}
        if kind not in declared[key]
    ]


def _instructed_kinds(registry: dict) -> dict[str, list[str]]:
    """The kinds a layer may instruct: events of a declared kind, and the answers the
    kernel's own `answering` instructs."""
    return {
        "handling": sorted(registry["$events"]["kinds"]),
        "answering": answer_kinds(),
    }


def _validate_event_clauses(key: str, kind: str, clauses, path) -> None:
    for clause in clauses:
        if "when" not in clause:
            continue
        try:
            check_schema(clause["when"])
        except SchemaError as error:
            raise registry_error(
                "invalid-when", path, key=key, kind=kind, **schema_reading(error)
            ) from error


def _validate_languages(languages: dict, path) -> None:
    if strays := sorted(
        extension
        for extension, language in languages["paths"].items()
        if language not in languages["names"]
    ):
        raise registry_error("undeclared-language", path, extensions=strays)


def _validate_data_contract(contract: str, declaration: dict, path) -> None:
    for expression in declaration.get("resources", []):
        try:
            jmespath.compile(expression)
        except JMESPathError as error:
            raise registry_error(
                "contract-resource",
                path,
                contract=contract,
                expression=expression,
                error=str(error),
            ) from error
    try:
        check_schema(declaration["schema"])
    except SchemaError as error:
        raise registry_error(
            "contract-schema", path, contract=contract, **schema_reading(error)
        ) from error
    if reference := unresolved_schema_reference(declaration["schema"]):
        raise registry_error(
            "contract-reference", path, contract=contract, reference=reference
        )
