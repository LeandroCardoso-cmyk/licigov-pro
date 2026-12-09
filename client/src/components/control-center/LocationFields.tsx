/**
 * ADMIN-UX-02 (UX-05) — UF + município do cliente comercial.
 *
 * - UF: as 27 unidades da Federação (lista local, `@shared/geo/brazilianStates`).
 * - Município: busca na lista oficial do IBGE filtrada pela UF (snapshot local carregado sob demanda — nenhuma
 *   chamada remota ao abrir o formulário). Sem acento/caixa na busca.
 * - Entrada manual EXPLÍCITA quando o nome não consta da lista, quando a lista não carrega ou sem UF; registros
 *   legados fora da lista (ex.: o sintético "Vila Horizonte") continuam válidos e aparecem identificados.
 * - Nenhum dos campos é obrigatório (prospecção com dados incompletos continua possível).
 */
import React, { useEffect, useMemo, useState } from "react";
import { Check, ChevronsUpDown, PenLine, X } from "lucide-react";
import { BRAZILIAN_STATES, isBrazilianUf } from "@shared/geo/brazilianStates";
import {
  MUNICIPALITY_SNAPSHOT_SOURCE,
  isOfficialMunicipality,
  loadMunicipalitySnapshot,
  municipalitiesOf,
  normalizeForSearch,
  type MunicipalitySnapshot,
} from "@shared/geo/municipalities";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const NO_UF = "__none__";
const MAX_RESULTS = 80;

export interface LocationValue {
  uf: string;
  municipio: string;
}

type SnapshotState = { status: "loading" } | { status: "ready"; snapshot: MunicipalitySnapshot } | { status: "error" };

function useMunicipalitySnapshot(): SnapshotState {
  const [state, setState] = useState<SnapshotState>({ status: "loading" });
  useEffect(() => {
    let alive = true;
    loadMunicipalitySnapshot()
      .then((snapshot) => alive && setState({ status: "ready", snapshot }))
      .catch(() => alive && setState({ status: "error" }));
    return () => {
      alive = false;
    };
  }, []);
  return state;
}

/** Filtra municípios pela busca (sem acento/caixa): prefixo primeiro, depois "contém". Puro — testado. */
export function filterMunicipalityNames(names: readonly string[], query: string, limit = MAX_RESULTS): { items: string[]; truncated: boolean } {
  const q = normalizeForSearch(query);
  if (!q) return { items: names.slice(0, limit), truncated: names.length > limit };
  const starts: string[] = [];
  const contains: string[] = [];
  for (const name of names) {
    const n = normalizeForSearch(name);
    if (n.startsWith(q)) starts.push(name);
    else if (n.includes(q)) contains.push(name);
  }
  const all = [...starts, ...contains];
  return { items: all.slice(0, limit), truncated: all.length > limit };
}

export function LocationFields({
  idPrefix,
  value,
  onChange,
}: {
  idPrefix: string;
  value: LocationValue;
  onChange: (next: LocationValue) => void;
}) {
  const snapshot = useMunicipalitySnapshot();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const uf = value.uf.trim().toUpperCase();
  const legacyUf = uf !== "" && !isBrazilianUf(uf);

  const names = useMemo(
    () => (snapshot.status === "ready" && isBrazilianUf(uf) ? municipalitiesOf(snapshot.snapshot, uf).map((m) => m.name) : []),
    [snapshot, uf],
  );
  const filtered = useMemo(() => filterMunicipalityNames(names, query), [names, query]);
  const municipio = value.municipio;
  const official =
    snapshot.status === "ready" && municipio.trim() !== "" && isOfficialMunicipality(snapshot.snapshot, uf, municipio);
  const typed = query.trim();
  const typedIsOfficial = snapshot.status === "ready" && typed !== "" && isOfficialMunicipality(snapshot.snapshot, uf, typed);
  const searchable = snapshot.status === "ready" && isBrazilianUf(uf);

  const changeUf = (next: string) => {
    const nextUf = next === NO_UF ? "" : next;
    // Município oficial da UF anterior não pertence à nova UF: limpa. Entrada manual é preservada.
    const keepMunicipio =
      !official || (snapshot.status === "ready" && isOfficialMunicipality(snapshot.snapshot, nextUf, municipio));
    onChange({ uf: nextUf, municipio: keepMunicipio ? municipio : "" });
  };

  const choose = (name: string) => {
    onChange({ uf, municipio: name });
    setQuery("");
    setOpen(false);
  };

  return (
    <div className="grid gap-3 sm:grid-cols-3" data-testid={`${idPrefix}-location`}>
      <div className="grid min-w-0 gap-1.5">
        <Label htmlFor={`${idPrefix}-uf`}>UF</Label>
        <Select value={uf === "" ? NO_UF : uf} onValueChange={changeUf}>
          <SelectTrigger id={`${idPrefix}-uf`} className="w-full min-w-0" data-testid={`${idPrefix}-uf`}>
            <SelectValue placeholder="UF" />
          </SelectTrigger>
          <SelectContent className="max-h-72">
            <SelectItem value={NO_UF}>Não informada</SelectItem>
            {legacyUf && <SelectItem value={uf}>{uf} (não reconhecida)</SelectItem>}
            {BRAZILIAN_STATES.map((s) => (
              <SelectItem key={s.uf} value={s.uf}>
                {s.uf} — {s.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="grid min-w-0 gap-1.5 sm:col-span-2">
        <Label htmlFor={`${idPrefix}-municipio`}>Município</Label>
        {searchable ? (
          <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQuery(""); }}>
            <div className="flex min-w-0 gap-1">
              <PopoverTrigger asChild>
                <Button
                  id={`${idPrefix}-municipio`}
                  type="button"
                  variant="outline"
                  role="combobox"
                  aria-expanded={open}
                  title={municipio || undefined}
                  className="min-w-0 flex-1 justify-between font-normal"
                  data-testid={`${idPrefix}-municipio`}
                >
                  <span className={`min-w-0 truncate ${municipio ? "" : "text-muted-foreground"}`}>
                    {municipio || "Pesquisar município…"}
                  </span>
                  <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
                </Button>
              </PopoverTrigger>
              {municipio && (
                <Button type="button" variant="ghost" size="icon" aria-label="Limpar município" onClick={() => onChange({ uf, municipio: "" })}>
                  <X className="h-4 w-4" />
                </Button>
              )}
            </div>
            <PopoverContent className="w-[min(22rem,calc(100vw-2rem))] p-0" align="start">
              <Command shouldFilter={false}>
                <CommandInput placeholder={`Buscar em ${uf}…`} value={query} onValueChange={setQuery} />
                <CommandList>
                  <CommandEmpty>Nenhum município oficial encontrado.</CommandEmpty>
                  {typed !== "" && !typedIsOfficial && (
                    <CommandGroup heading="Entrada manual">
                      <CommandItem value={`manual:${typed}`} onSelect={() => choose(typed)} data-testid={`${idPrefix}-municipio-manual`}>
                        <PenLine className="h-4 w-4" />
                        <span className="min-w-0 truncate">Usar “{typed}” (fora da lista do IBGE)</span>
                      </CommandItem>
                    </CommandGroup>
                  )}
                  <CommandGroup heading={`Municípios — ${uf} (IBGE)`}>
                    {filtered.items.map((name) => (
                      <CommandItem key={name} value={name} onSelect={() => choose(name)}>
                        <Check className={`h-4 w-4 ${name === municipio ? "opacity-100" : "opacity-0"}`} />
                        <span className="min-w-0 truncate">{name}</span>
                      </CommandItem>
                    ))}
                    {filtered.truncated && (
                      <p className="px-2 py-1.5 text-xs text-muted-foreground">Continue digitando para refinar a busca.</p>
                    )}
                  </CommandGroup>
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
        ) : (
          <Input
            id={`${idPrefix}-municipio`}
            value={municipio}
            placeholder={snapshot.status === "loading" ? "Carregando lista…" : "Digite o município"}
            onChange={(e) => onChange({ uf, municipio: e.target.value })}
            data-testid={`${idPrefix}-municipio-input`}
          />
        )}
        <p className="text-xs text-muted-foreground" data-testid={`${idPrefix}-municipio-help`}>
          {snapshot.status === "error"
            ? "Lista oficial do IBGE indisponível no momento — informe o município manualmente."
            : !isBrazilianUf(uf)
              ? "Selecione a UF para pesquisar na lista oficial do IBGE (opcional)."
              : municipio.trim() !== "" && snapshot.status === "ready" && !official
                ? "Entrada manual — não consta da lista oficial do IBGE para esta UF."
                : `Fonte: ${MUNICIPALITY_SNAPSHOT_SOURCE}.`}
        </p>
      </div>
    </div>
  );
}
