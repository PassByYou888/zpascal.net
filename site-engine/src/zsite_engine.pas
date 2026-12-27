program zsite_engine;
{ ============================================================================
  zsite_engine v2 - Z-Studio operating site data / recommendation / search backend
  Pure Free Pascal / Object Pascal (Z series).
  - /api/recommend : Z.Learn.Recommend with personas and multi-kind content
                     kinds: capability | solution | project | update | image | all
  - /api/personas  : built-in reader personas for the site UI
  - /api/search    : capability catalog search
  - /api/site/*    : live operating data bundle (projects / updates / meta / live)
  Listens on 127.0.0.1 only; zforum reverse-proxies public API routes.
  All engine literals are ASCII; Chinese copy is localized by the frontend.
  ============================================================================ }
{$mode delphi}{$H+}

uses
  SysUtils, Classes, fphttpserver, httpdefs, fpjson, jsonparser,
  Z.Core, Z.Learn.Type_LIB, Z.Learn.Recommend;

const
  ENGINE_NAME = 'zsite_engine';
  ENGINE_VERSION = '2.0.0';
  FEATURE_DIM = 1024;
  IMG_DIM = 128;
  PSEUDO_QUERY_ID = 9000;
  PSEUDO_PERSONA_ID = 9001;
  COLD_USER_ID = 999999;
  PERSONA_DEFAULT = 'explorer';

type
  TStr = UTF8String;
  TStrArray = array of TStr;

  TItemInfo = record
    Kind: TStr;
    Id: TStr;
    Slug: TStr;
    Product: TStr;
    Title: TStr;
    TitleEn: TStr;
    Summary: TStr;
    SummaryEn: TStr;
    Category: TStr;
    CategoryName: TStr;
    TypeName: TStr;
    Image: TStr;
    ImageAlt: TStr;
    DetailPath: TStr;
    Repo: TStr;
    RepoLabel: TStr;
    Link: TStr;
    Tag: TStr;
    Date: TStr;
    Keywords: TStrArray;
    OrderNo: Integer;
    Popularity: Integer;
  end;
  TItemArray = array of TItemInfo;

  TImageInfo = record
    Id: TStr;
    Src: TStr;
    Repo: TStr;
    RepoUrl: TStr;
    Path: TStr;
    Title: TStr;
    Domain: TStr;
    Caps: TStrArray;
    W: Integer;
    H: Integer;
  end;
  TImageArray = array of TImageInfo;
  TImageVecArray = array of TLVec;
  TIntArray = array of Integer;

  TLocalHttpServer = class(TFPHttpServer)
  published
    property Address;
  end;

  TEngineHttp = class
  public
    procedure HandleRequest(Sender: TObject;
      var ARequest: TFPHTTPConnectionRequest;
      var AResponse: TFPHTTPConnectionResponse);
  end;

var
  FItems: TItemArray;
  FImages: TImageArray;
  FImageVecs: TImageVecArray;
  FDataDir: string;
  FSiteDataDir: string;

{ ---------------- basic helpers ---------------- }
function RawUtf8(const S: string): TStr;
begin
  SetLength(Result, Length(S));
  if Length(S) > 0 then
    Move(S[1], Result[1], Length(S));
end;

function JStr(O: TJSONObject; const Name: string): TStr;
var
  D: TJSONData;
begin
  Result := '';
  if O = nil then Exit;
  D := O.Find(Name);
  if D = nil then Exit;
  if D.JSONType = jtString then
    Result := UTF8Encode(D.AsString)
  else if D.JSONType = jtNumber then
    Result := UTF8String(D.AsString)
  else if D.JSONType = jtBoolean then
  begin
    if D.AsBoolean then Result := 'true' else Result := 'false';
  end;
end;

function JInt(O: TJSONObject; const Name: string; Default: Integer): Integer;
var
  D: TJSONData;
begin
  Result := Default;
  if O = nil then Exit;
  D := O.Find(Name);
  if (D <> nil) and (D.JSONType = jtNumber) then
    Result := D.AsInteger;
end;

function JBool(O: TJSONObject; const Name: string; Default: Boolean): Boolean;
var
  D: TJSONData;
begin
  Result := Default;
  if O = nil then Exit;
  D := O.Find(Name);
  if (D <> nil) and (D.JSONType = jtBoolean) then
    Result := D.AsBoolean;
end;

function JStrArray(O: TJSONObject; const Name: string): TStrArray;
var
  D: TJSONData;
  A: TJSONArray;
  I: Integer;
begin
  Result := nil;
  if O = nil then Exit;
  D := O.Find(Name);
  if (D = nil) or not (D is TJSONArray) then Exit;
  A := TJSONArray(D);
  SetLength(Result, A.Count);
  for I := 0 to A.Count - 1 do
    Result[I] := UTF8Encode(A.Strings[I]);
end;

function ReadFileUtf8(const Path: string): TStr;
var
  FS: TFileStream;
  N: Int64;
begin
  Result := '';
  if not FileExists(Path) then Exit;
  FS := TFileStream.Create(Path, fmOpenRead or fmShareDenyNone);
  try
    N := FS.Size;
    SetLength(Result, N);
    if N > 0 then FS.ReadBuffer(Result[1], N);
  finally
    FS.Free;
  end;
end;

function JsonEsc(const S: TStr): TStr;
var
  i: Integer;
  c: Char;
  b: Byte;
  buf: TStr;
begin
  Result := '';
  for i := 1 to Length(S) do
  begin
    c := S[i];
    b := Ord(c);
    case c of
      '"': Result := Result + '\"';
      '\': Result := Result + '\\';
      #8: Result := Result + '\b';
      #9: Result := Result + '\t';
      #10: Result := Result + '\n';
      #12: Result := Result + '\f';
      #13: Result := Result + '\r';
    else
      if b < 32 then
      begin
        buf := IntToHex(b, 2);
        Result := Result + '\u00' + buf;
      end
      else
        Result := Result + c;
    end;
  end;
end;

function NumJson(const V: Double; const Digits: Integer = 4): TStr;
var
  FS: TFormatSettings;
begin
  FS := DefaultFormatSettings;
  FS.DecimalSeparator := '.';
  Result := UTF8String(Format('%.' + IntToStr(Digits) + 'f', [V], FS));
  while (Length(Result) > 0) and (Result[Length(Result)] = '0') do
    Delete(Result, Length(Result), 1);
  if (Length(Result) > 0) and (Result[Length(Result)] = '.') then
    Result := Result + '0';
  if Result = '' then Result := '0';
end;

function CatIndex(const Category: TStr): Integer;
begin
  if Category = 'dev' then Result := 0
  else if Category = 'voice' then Result := 1
  else if Category = 'vision' then Result := 2
  else if Category = 'data' then Result := 3
  else if Category = 'media' then Result := 4
  else if Category = 'industry' then Result := 5
  else if Category = 'systems' then Result := 6
  else Result := -1;
end;

function HashFNV(const S: TStr): Cardinal;
var
  I: Integer;
begin
  Result := 2166136261;
  for I := 1 to Length(S) do
  begin
    Result := Result xor Ord(S[I]);
    Result := Result * 16777619;
  end;
end;

function StrArrayContains(const A: TStrArray; const V: TStr): Boolean;
var
  I: Integer;
begin
  for I := 0 to High(A) do
    if A[I] = V then Exit(True);
  Result := False;
end;

procedure ArrayAdd(var A: TStrArray; const V: TStr);
begin
  SetLength(A, Length(A) + 1);
  A[High(A)] := V;
end;

function StrArrayJson(const A: TStrArray): TStr;
var
  I: Integer;
begin
  Result := '[';
  for I := 0 to High(A) do
  begin
    if I > 0 then Result := Result + ',';
    Result := Result + '"' + JsonEsc(A[I]) + '"';
  end;
  Result := Result + ']';
end;

function EmptyItem(const Kind, Id: TStr): TItemInfo;
begin
  Result.Kind := Kind;
  Result.Id := Id;
  Result.Slug := Id;
  Result.Product := '';
  Result.Title := '';
  Result.TitleEn := '';
  Result.Summary := '';
  Result.SummaryEn := '';
  Result.Category := '';
  Result.CategoryName := '';
  Result.TypeName := Kind;
  Result.Image := '';
  Result.ImageAlt := '';
  Result.DetailPath := '';
  Result.Repo := '';
  Result.RepoLabel := '';
  Result.Link := '';
  Result.Tag := '';
  Result.Date := '';
  Result.Keywords := nil;
  Result.OrderNo := 999;
  Result.Popularity := 5;
end;

{ ---------------- personas ---------------- }
function NormalizeProfile(const P: TStr): TStr;
var
  S: TStr;
begin
  S := LowerCase(Trim(P));
  if (S = 'developer') or (S = 'industry') or (S = 'creator') or (S = 'researcher') or (S = 'explorer') then
    Result := S
  else
    Result := PERSONA_DEFAULT;
end;

function PersonaNameEn(const Id: TStr): TStr;
begin
  if Id = 'developer' then Result := 'Independent Developer'
  else if Id = 'industry' then Result := 'Industry Technical Lead'
  else if Id = 'creator' then Result := 'Content & Media Creator'
  else if Id = 'researcher' then Result := 'AI Researcher & Learner'
  else Result := 'Technical Explorer';
end;

function PersonaWhoEn(const Id: TStr): TStr;
begin
  if Id = 'developer' then Result := 'A developer integrating Z-series capabilities into desktop tools, services and cross-language projects.'
  else if Id = 'industry' then Result := 'A technical lead evaluating local, deployable vision, quality control and data solutions.'
  else if Id = 'creator' then Result := 'A creator or media engineer building voice, subtitle, audio and video production workflows.'
  else if Id = 'researcher' then Result := 'An AI learner or researcher exploring local models, vision, speech and cross-language bridges.'
  else Result := 'A first-time visitor exploring real, runnable software capabilities and interfaces.';
end;

function PersonaFocusEn(const Id: TStr): TStr;
begin
  if Id = 'developer' then Result := 'desktop tools, SQLite/data, cross-language APIs, automation and practical integration'
  else if Id = 'industry' then Result := 'industrial vision, measurement, quality control, MQTT, local data and deployment'
  else if Id = 'creator' then Result := 'TTS, ASR, captions, streaming, codecs, audio and video production'
  else if Id = 'researcher' then Result := 'SAM3 vision, speech recognition, translation, chart data, expressions and AI agents'
  else Result := 'a balanced tour of real capabilities, solutions, projects and interface screenshots';
end;

function PersonaKeywords(const Id: TStr): TStr;
begin
  if Id = 'developer' then
    Result := 'zstudio desktop sqlite lcl cli api json abi cross language automation tts asr chart data install'
  else if Id = 'industry' then
    Result := 'industry industrial vision measurement gauge quality control spc mqtt cv tool analysis storage deployment local'
  else if Id = 'creator' then
    Result := 'tts asr caption subtitle dubbing stream media streaming codec h264 h265 audio video ffmpeg mini audio chart'
  else if Id = 'researcher' then
    Result := 'sam3 segmentation vision model speech sensevoice whisper translation chinese expression data chart ai agent'
  else
    Result := 'zstudio overview real screenshots desktop starter cross language voice vision chart media industry systems';
end;

procedure ApplyPersonaToVec(var V: TLVec; const Dim: Integer; const Id: TStr; const Scale: TLFloat);
begin
  if Id = 'developer' then
  begin
    V[0] := 1.05 * Scale; V[1] := 0.38 * Scale; V[2] := 0.38 * Scale; V[3] := 0.82 * Scale;
    V[4] := 0.48 * Scale; V[5] := 0.28 * Scale; V[6] := 0.78 * Scale;
  end
  else if Id = 'industry' then
  begin
    V[0] := 0.32 * Scale; V[1] := 0.18 * Scale; V[2] := 0.88 * Scale; V[3] := 0.72 * Scale;
    V[4] := 0.26 * Scale; V[5] := 1.0 * Scale; V[6] := 0.62 * Scale;
  end
  else if Id = 'creator' then
  begin
    V[0] := 0.32 * Scale; V[1] := 0.96 * Scale; V[2] := 0.46 * Scale; V[3] := 0.46 * Scale;
    V[4] := 1.0 * Scale; V[5] := 0.16 * Scale; V[6] := 0.26 * Scale;
  end
  else if Id = 'researcher' then
  begin
    V[0] := 0.55 * Scale; V[1] := 0.82 * Scale; V[2] := 0.95 * Scale; V[3] := 0.66 * Scale;
    V[4] := 0.38 * Scale; V[5] := 0.26 * Scale; V[6] := 0.38 * Scale;
  end
  else
  begin
    V[0] := 0.78 * Scale; V[1] := 0.64 * Scale; V[2] := 0.64 * Scale; V[3] := 0.66 * Scale;
    V[4] := 0.62 * Scale; V[5] := 0.58 * Scale; V[6] := 0.60 * Scale;
  end;
end;

function PersonaJson(const Id: TStr): TStr;
begin
  Result := '{"id":"' + JsonEsc(Id) + '"' +
    ',"name_en":"' + JsonEsc(PersonaNameEn(Id)) + '"' +
    ',"who_en":"' + JsonEsc(PersonaWhoEn(Id)) + '"' +
    ',"focus_en":"' + JsonEsc(PersonaFocusEn(Id)) + '"' +
    ',"default":' + BoolToStr(Id = PERSONA_DEFAULT, 'true', 'false') + '}';
end;

function PersonasListJson: TStr;
begin
  Result := '[' + PersonaJson('explorer') + ',' + PersonaJson('developer') + ',' +
    PersonaJson('industry') + ',' + PersonaJson('creator') + ',' + PersonaJson('researcher') + ']';
end;

{ ---------------- vector utilities ---------------- }
function NewVecD(const Dim: Integer): TLVec;
begin
  SetLength(Result, Dim);
  FillChar(Result[0], Dim * SizeOf(TLFloat), 0);
end;

function VecNormD(const V: TLVec; const Dim: Integer): TLFloat;
var
  I: Integer;
begin
  Result := 0;
  for I := 0 to Dim - 1 do
    Result := Result + V[I] * V[I];
  Result := Sqrt(Result);
end;

procedure NormalizeVecD(var V: TLVec; const Dim: Integer);
var
  I: Integer;
  N: TLFloat;
begin
  N := VecNormD(V, Dim);
  if N > 1E-9 then
    for I := 0 to Dim - 1 do
      V[I] := V[I] / N;
end;

procedure AddHashD(var V: TLVec; const Dim, Base: Integer; const Tok: TStr; const W: TLFloat);
var
  Idx: Integer;
begin
  Idx := Base + Integer(HashFNV(Tok) mod Cardinal(Dim - Base));
  V[Idx] := V[Idx] + W;
end;

procedure AddTokensD(var V: TLVec; const Dim, Base: Integer; const Text: TStr; const W: TLFloat);
var
  I, N, CLen: Integer;
  B: Byte;
  Tok, PrevCJK, AsciiBuf: TStr;
  Ch: Char;
begin
  I := 1;
  N := Length(Text);
  PrevCJK := '';
  AsciiBuf := '';
  while I <= N do
  begin
    B := Ord(Text[I]);
    if ((B >= 48) and (B <= 57)) or ((B >= 65) and (B <= 90)) or ((B >= 97) and (B <= 122)) then
    begin
      Ch := Text[I];
      if (Ch >= 'A') and (Ch <= 'Z') then
        Ch := Char(Ord(Ch) + 32);
      AsciiBuf := AsciiBuf + Ch;
      PrevCJK := '';
      Inc(I);
    end
    else
    begin
      if AsciiBuf <> '' then
      begin
        if Length(AsciiBuf) >= 2 then
          AddHashD(V, Dim, Base, 'w:' + AsciiBuf, W * 1.15)
        else
          AddHashD(V, Dim, Base, 'w:' + AsciiBuf, W * 0.35);
        AsciiBuf := '';
      end;
      if B >= 128 then
      begin
        if (B and $E0) = $C0 then CLen := 2
        else if (B and $F0) = $E0 then CLen := 3
        else if (B and $F8) = $F0 then CLen := 4
        else CLen := 1;
        if I + CLen - 1 > N then CLen := 1;
        Tok := Copy(Text, I, CLen);
        AddHashD(V, Dim, Base, 'c:' + Tok, W * 0.55);
        if PrevCJK <> '' then
          AddHashD(V, Dim, Base, 'b:' + PrevCJK + Tok, W * 1.0);
        PrevCJK := Tok;
        Inc(I, CLen);
      end
      else
      begin
        PrevCJK := '';
        Inc(I);
      end;
    end;
  end;
  if AsciiBuf <> '' then
  begin
    if Length(AsciiBuf) >= 2 then
      AddHashD(V, Dim, Base, 'w:' + AsciiBuf, W * 1.15)
    else
      AddHashD(V, Dim, Base, 'w:' + AsciiBuf, W * 0.35);
  end;
end;

{ ---------------- catalog loading ---------------- }
procedure LoadCatalog(const FileName: string);
var
  Txt: TStr;
  D: TJSONData;
  RootObj, ItemObj: TJSONObject;
  Arr: TJSONArray;
  I, J, Idx: Integer;
  Data: TJSONData;
  Tmp: TItemInfo;
  It: TItemInfo;
begin
  Txt := ReadFileUtf8(FileName);
  if Txt = '' then
    raise Exception.Create('catalog not found: ' + FileName);
  D := GetJSON(Txt);
  if D = nil then
    raise Exception.Create('catalog JSON parse failed: ' + FileName);
  try
    if not (D is TJSONObject) then
      raise Exception.Create('catalog root must be object');
    RootObj := TJSONObject(D);
    Data := RootObj.Find('items');
    if (Data = nil) or not (Data is TJSONArray) then
      raise Exception.Create('catalog.items missing');
    Arr := TJSONArray(Data);
    SetLength(FItems, Arr.Count);
    for I := 0 to Arr.Count - 1 do
    begin
      ItemObj := Arr.Objects[I];
      It := EmptyItem('capability', JStr(ItemObj, 'slug'));
      It.Slug := JStr(ItemObj, 'slug');
      It.Product := JStr(ItemObj, 'product');
      It.Title := JStr(ItemObj, 'title');
      It.TitleEn := JStr(ItemObj, 'title_en');
      It.Summary := JStr(ItemObj, 'summary');
      It.SummaryEn := JStr(ItemObj, 'summary_en');
      It.Category := JStr(ItemObj, 'category');
      It.CategoryName := JStr(ItemObj, 'category_name');
      It.TypeName := JStr(ItemObj, 'type');
      It.Image := JStr(ItemObj, 'image');
      It.ImageAlt := JStr(ItemObj, 'image_alt');
      It.DetailPath := JStr(ItemObj, 'detail_path');
      It.Repo := JStr(ItemObj, 'repo');
      It.RepoLabel := JStr(ItemObj, 'repo_label');
      It.OrderNo := JInt(ItemObj, 'order', 999);
      It.Keywords := JStrArray(ItemObj, 'keywords');
      It.Popularity := 16 - (I div 2);
      if It.Popularity < 3 then It.Popularity := 3;
      if It.Category = 'dev' then Inc(It.Popularity, 3);
      if It.Category = 'voice' then Inc(It.Popularity, 1);
      if It.DetailPath = '' then
        It.DetailPath := UTF8String('capability/' + string(It.Slug) + '.html');
      FItems[I] := It;
    end;
    for I := 0 to High(FItems) - 1 do
      for J := I + 1 to High(FItems) do
        if FItems[J].OrderNo < FItems[I].OrderNo then
        begin
          Tmp := FItems[I];
          FItems[I] := FItems[J];
          FItems[J] := Tmp;
        end;
  finally
    D.Free;
  end;
end;

function FindCapBySlug(const Slug: TStr): Integer;
var
  I: Integer;
begin
  Result := -1;
  for I := 0 to High(FItems) do
    if (FItems[I].Slug = Slug) or (FItems[I].Id = Slug) then
      Exit(I);
end;

function CapForDetailPath(const P: TStr): Integer;
var
  I: Integer;
  Low: TStr;
begin
  Result := -1;
  if P = '' then Exit;
  Low := LowerCase(P);
  for I := 0 to High(FItems) do
    if (FItems[I].DetailPath <> '') and (Pos(LowerCase(FItems[I].DetailPath), Low) > 0) then
      Exit(I);
end;

function CapForText(const Txt: TStr): Integer;
var
  I: Integer;
  Hay, Needle: TStr;
begin
  Result := -1;
  Hay := LowerCase(Txt);
  for I := 0 to High(FItems) do
  begin
    if FItems[I].Product <> '' then
    begin
      Needle := LowerCase(FItems[I].Product);
      if (Length(Needle) >= 3) and (Pos(Needle, Hay) > 0) then Exit(I);
    end;
    if FItems[I].Slug <> '' then
    begin
      Needle := LowerCase(FItems[I].Slug);
      if (Length(Needle) >= 4) and (Pos(Needle, Hay) > 0) then Exit(I);
    end;
  end;
end;

{ ---------------- gallery index loading ---------------- }
procedure LoadGalleryIndex(const FileName: string);
var
  Txt: TStr;
  D: TJSONData;
  RootObj, ItemObj: TJSONObject;
  Data: TJSONData;
  Arr: TJSONArray;
  I: Integer;
  Img: TImageInfo;
  V: TLVec;
  CI, K: Integer;
  Kw: TStr;
begin
  FImages := nil;
  FImageVecs := nil;
  Txt := ReadFileUtf8(FileName);
  if Txt = '' then Exit;
  D := GetJSON(Txt);
  if D = nil then Exit;
  try
    if not (D is TJSONObject) then Exit;
    RootObj := TJSONObject(D);
    Data := RootObj.Find('items');
    if (Data = nil) or not (Data is TJSONArray) then Exit;
    Arr := TJSONArray(Data);
    SetLength(FImages, Arr.Count);
    SetLength(FImageVecs, Arr.Count);
    for I := 0 to Arr.Count - 1 do
    begin
      ItemObj := Arr.Objects[I];
      Img.Id := JStr(ItemObj, 'id');
      Img.Src := JStr(ItemObj, 'src');
      Img.Repo := JStr(ItemObj, 'repo');
      Img.RepoUrl := JStr(ItemObj, 'repo_url');
      Img.Path := JStr(ItemObj, 'path');
      Img.Title := JStr(ItemObj, 'title');
      Img.Domain := JStr(ItemObj, 'domain');
      Img.Caps := JStrArray(ItemObj, 'caps');
      Img.W := JInt(ItemObj, 'w', 0);
      Img.H := JInt(ItemObj, 'h', 0);
      FImages[I] := Img;
      V := NewVecD(IMG_DIM);
      CI := CatIndex(Img.Domain);
      if CI >= 0 then V[CI] := 3.4;
      AddTokensD(V, IMG_DIM, 7, Img.Repo + ' ' + Img.Title + ' ' + Img.Path, 1.0);
      Kw := '';
      for K := 0 to High(Img.Caps) do
        Kw := Kw + ' cap ' + Img.Caps[K];
      if Kw <> '' then AddTokensD(V, IMG_DIM, 7, Kw, 1.35);
      NormalizeVecD(V, IMG_DIM);
      FImageVecs[I] := V;
    end;
  finally
    D.Free;
  end;
end;

{ ---------------- dynamic content loading ---------------- }
function LoadSolutions(const FileName: string): TItemArray;
var
  Txt: TStr;
  D: TJSONData;
  RootObj, ItemObj, FirstCapObj: TJSONObject;
  Data: TJSONData;
  Arr, StackArr: TJSONArray;
  I, J, FirstCap: Integer;
  It: TItemInfo;
  Stack: TStrArray;
begin
  Result := nil;
  Txt := ReadFileUtf8(FileName);
  if Txt = '' then Exit;
  D := GetJSON(Txt);
  if D = nil then Exit;
  try
    if not (D is TJSONObject) then Exit;
    RootObj := TJSONObject(D);
    Data := RootObj.Find('items');
    if (Data = nil) or not (Data is TJSONArray) then Exit;
    Arr := TJSONArray(Data);
    SetLength(Result, Arr.Count);
    for I := 0 to Arr.Count - 1 do
    begin
      ItemObj := Arr.Objects[I];
      It := EmptyItem('solution', JStr(ItemObj, 'id'));
      It.Title := JStr(ItemObj, 'title');
      It.TitleEn := JStr(ItemObj, 'title_en');
      It.Summary := JStr(ItemObj, 'tagline');
      if It.Summary = '' then It.Summary := JStr(ItemObj, 'description');
      It.SummaryEn := JStr(ItemObj, 'tagline_en');
      if It.SummaryEn = '' then It.SummaryEn := JStr(ItemObj, 'summary_en');
      if It.SummaryEn = '' then It.SummaryEn := JStr(ItemObj, 'description_en');
      It.CategoryName := JStr(ItemObj, 'index');
      It.TypeName := 'solution';
      It.DetailPath := 'solutions.html#' + string(It.Id);
      It.Link := It.DetailPath;
      It.Keywords := JStrArray(ItemObj, 'keywords');
      Stack := JStrArray(ItemObj, 'stack');
      It.Popularity := 13 - I;
      if It.Popularity < 4 then It.Popularity := 4;
      FirstCap := -1;
      if Length(Stack) > 0 then
      begin
        FirstCap := FindCapBySlug(Stack[0]);
        for J := 0 to High(Stack) do
        begin
          ArrayAdd(It.Keywords, Stack[J]);
          if FirstCap < 0 then
            FirstCap := FindCapBySlug(Stack[J]);
        end;
      end;
      if FirstCap >= 0 then
      begin
        It.Category := FItems[FirstCap].Category;
        It.Image := FItems[FirstCap].Image;
        It.ImageAlt := FItems[FirstCap].ImageAlt;
        It.Product := FItems[FirstCap].Product;
      end;
      if It.Category = '' then It.Category := 'dev';
      Result[I] := It;
    end;
  finally
    D.Free;
  end;
end;

function LoadProjects(const FileName: string): TItemArray;
var
  Txt: TStr;
  D: TJSONData;
  RootObj, ItemObj, GhObj: TJSONObject;
  Data, GhData: TJSONData;
  Arr: TJSONArray;
  I, K, Cap: Integer;
  It: TItemInfo;
  Repo, Desc: TStr;
begin
  Result := nil;
  Txt := ReadFileUtf8(FileName);
  if Txt = '' then Exit;
  D := GetJSON(Txt);
  if D = nil then Exit;
  try
    if not (D is TJSONObject) then Exit;
    RootObj := TJSONObject(D);
    Data := RootObj.Find('items');
    if (Data = nil) or not (Data is TJSONArray) then Exit;
    Arr := TJSONArray(Data);
    SetLength(Result, Arr.Count);
    for I := 0 to Arr.Count - 1 do
    begin
      ItemObj := Arr.Objects[I];
      It := EmptyItem('project', JStr(ItemObj, 'id'));
      It.Product := JStr(ItemObj, 'product');
      if It.Product = '' then It.Product := JStr(ItemObj, 'id');
      It.Title := JStr(ItemObj, 'title');
      It.TitleEn := JStr(ItemObj, 'title_en');
      It.CategoryName := JStr(ItemObj, 'category');
      It.Repo := JStr(ItemObj, 'repo');
      It.RepoLabel := JStr(ItemObj, 'repoLabel');
      It.DetailPath := JStr(ItemObj, 'detailPath');
      if It.DetailPath = '' then It.DetailPath := 'projects.html';
      It.Link := It.DetailPath;
      It.Keywords := JStrArray(ItemObj, 'products');
      ArrayAdd(It.Keywords, JStr(ItemObj, 'repoLabel'));
      ArrayAdd(It.Keywords, JStr(ItemObj, 'category'));
      It.Popularity := 8;
      Desc := '';
      GhData := ItemObj.Find('github');
      if (GhData <> nil) and (GhData is TJSONObject) then
      begin
        GhObj := TJSONObject(GhData);
        Desc := JStr(GhObj, 'description');
        It.Popularity := 5 + JInt(GhObj, 'stars', 0);
        if It.Popularity > 16 then It.Popularity := 16;
        It.Date := JStr(GhObj, 'pushedAt');
        if JStr(GhObj, 'htmlUrl') <> '' then Repo := JStr(GhObj, 'htmlUrl');
      end;
      if It.Popularity < 4 then It.Popularity := 4;
      It.Summary := Desc;
      if It.Summary = '' then It.Summary := It.Title;
      It.SummaryEn := JStr(ItemObj, 'summary_en');
      Cap := CapForDetailPath(It.DetailPath);
      if Cap < 0 then Cap := CapForText(It.Product + ' ' + It.Title + ' ' + It.Keywords[0]);
      if Cap >= 0 then
      begin
        It.Category := FItems[Cap].Category;
        It.CategoryName := FItems[Cap].CategoryName;
        It.Image := FItems[Cap].Image;
        It.ImageAlt := FItems[Cap].ImageAlt;
        It.DetailPath := FItems[Cap].DetailPath;
        It.Link := It.DetailPath;
        for K := 0 to High(FItems[Cap].Keywords) do ArrayAdd(It.Keywords, FItems[Cap].Keywords[K]);
      end;
      if It.Category = '' then It.Category := 'dev';
      Result[I] := It;
    end;
  finally
    D.Free;
  end;
end;

function LoadUpdates(const FileName: string): TItemArray;
var
  Txt: TStr;
  D: TJSONData;
  RootObj, ItemObj: TJSONObject;
  Data: TJSONData;
  Arr: TJSONArray;
  I, Cap: Integer;
  It: TItemInfo;
  Link, Title, Tag, DateS: TStr;
begin
  Result := nil;
  Txt := ReadFileUtf8(FileName);
  if Txt = '' then Exit;
  D := GetJSON(Txt);
  if D = nil then Exit;
  try
    if not (D is TJSONObject) then Exit;
    RootObj := TJSONObject(D);
    Data := RootObj.Find('items');
    if (Data = nil) or not (Data is TJSONArray) then Exit;
    Arr := TJSONArray(Data);
    SetLength(Result, Arr.Count);
    for I := 0 to Arr.Count - 1 do
    begin
      ItemObj := Arr.Objects[I];
      Title := JStr(ItemObj, 'title');
      DateS := JStr(ItemObj, 'date');
      Tag := JStr(ItemObj, 'tag');
      Link := JStr(ItemObj, 'link');
      It := EmptyItem('update', UTF8String('upd-' + IntToHex(HashFNV(Title + '|' + DateS), 8)));
      It.Title := Title;
      It.TitleEn := JStr(ItemObj, 'title_en');
      It.Summary := JStr(ItemObj, 'summary');
      It.SummaryEn := JStr(ItemObj, 'summary_en');
      It.Tag := Tag;
      It.Date := DateS;
      It.Link := Link;
      It.DetailPath := Link;
      if It.DetailPath = '' then It.DetailPath := 'updates.html';
      It.Keywords := [Tag, DateS];
      It.Popularity := 6;
      Cap := CapForDetailPath(Link);
      if Cap < 0 then Cap := CapForText(Title + ' ' + JStr(ItemObj, 'summary'));
      if Cap >= 0 then
      begin
        It.Category := FItems[Cap].Category;
        It.CategoryName := FItems[Cap].CategoryName;
        It.Image := FItems[Cap].Image;
        It.ImageAlt := FItems[Cap].ImageAlt;
        It.Product := FItems[Cap].Product;
        It.Popularity := It.Popularity + 3;
      end;
      if It.Category = '' then It.Category := 'dev';
      Result[I] := It;
    end;
  finally
    D.Free;
  end;
end;

function LoadKind(const Kind: TStr): TItemArray;
var
  Sol, Proj, Upd: TItemArray;
  I, N: Integer;
  procedure Append(const A: TItemArray);
  var
    K: Integer;
  begin
    for K := 0 to High(A) do
    begin
      SetLength(Result, N + 1);
      Result[N] := A[K];
      Inc(N);
    end;
  end;
begin
  Result := nil;
  N := 0;
  if Kind = 'capability' then
  begin
    SetLength(Result, Length(FItems));
    for I := 0 to High(FItems) do Result[I] := FItems[I];
    Exit;
  end;
  if (Kind = 'solution') or (Kind = 'all') then
  begin
    Sol := LoadSolutions(IncludeTrailingPathDelimiter(FDataDir) + 'solutions.json');
    Append(Sol);
  end;
  if (Kind = 'project') or (Kind = 'all') then
  begin
    Proj := LoadProjects(IncludeTrailingPathDelimiter(FSiteDataDir) + 'projects.json');
    Append(Proj);
  end;
  if (Kind = 'update') or (Kind = 'all') then
  begin
    Upd := LoadUpdates(IncludeTrailingPathDelimiter(FSiteDataDir) + 'updates.json');
    Append(Upd);
  end;
  if Kind = 'all' then
  begin
    for I := 0 to High(FItems) do
    begin
      SetLength(Result, N + 1);
      Result[N] := FItems[I];
      Inc(N);
    end;
  end;
end;

{ ---------------- feature building ---------------- }
function BuildItemFeature(const It: TItemInfo): TLVec;
var
  V: TLVec;
  I, CI, J: Integer;
  Kw: TStr;
begin
  V := NewVecD(FEATURE_DIM);
  CI := CatIndex(It.Category);
  if CI >= 0 then V[CI] := 3.6;
  I := 7 + Integer(HashFNV('type:' + It.TypeName) mod 9);
  V[I] := V[I] + 1.1;
  I := 16 + Integer(HashFNV('kind:' + It.Kind) mod 8);
  V[I] := V[I] + 0.6;
  Kw := '';
  for J := 0 to High(It.Keywords) do
    Kw := Kw + ' ' + It.Keywords[J];
  AddTokensD(V, FEATURE_DIM, 32, It.Product + ' ' + It.Title + ' ' + It.TitleEn + ' ' + Kw + ' ' + It.Tag, 1.15);
  AddTokensD(V, FEATURE_DIM, 32, It.Summary + ' ' + It.SummaryEn, 0.38);
  AddTokensD(V, FEATURE_DIM, 32, It.CategoryName, 0.55);
  AddTokensD(V, FEATURE_DIM, 32, It.Kind + ' ' + It.Id, 0.35);
  NormalizeVecD(V, FEATURE_DIM);
  Result := V;
end;

function BuildPersonaFeature(const Profile: TStr): TLVec;
var
  V: TLVec;
begin
  V := NewVecD(FEATURE_DIM);
  ApplyPersonaToVec(V, FEATURE_DIM, Profile, 2.6);
  AddTokensD(V, FEATURE_DIM, 32, PersonaKeywords(Profile), 0.9);
  NormalizeVecD(V, FEATURE_DIM);
  Result := V;
end;

function BuildQueryFeature(const Q, Domain: TStr): TLVec;
var
  V: TLVec;
  CI: Integer;
begin
  V := NewVecD(FEATURE_DIM);
  if Trim(Q) <> '' then
    AddTokensD(V, FEATURE_DIM, 32, Q, 1.6);
  if Domain <> '' then
  begin
    CI := CatIndex(Domain);
    if CI >= 0 then V[CI] := V[CI] + 3.6;
  end;
  NormalizeVecD(V, FEATURE_DIM);
  Result := V;
end;

function BuildImageQueryFeature(const Profile, Q, Domain, Cap, Repo: TStr): TLVec;
var
  V: TLVec;
  CI: Integer;
begin
  V := NewVecD(IMG_DIM);
  ApplyPersonaToVec(V, IMG_DIM, Profile, 2.2);
  AddTokensD(V, IMG_DIM, 7, PersonaKeywords(Profile), 0.85);
  if Trim(Q) <> '' then
    AddTokensD(V, IMG_DIM, 7, Q, 1.25);
  if Cap <> '' then
    AddTokensD(V, IMG_DIM, 7, 'cap ' + Cap, 2.1);
  if Repo <> '' then
    AddTokensD(V, IMG_DIM, 7, Repo, 1.3);
  if Domain <> '' then
  begin
    CI := CatIndex(Domain);
    if CI >= 0 then V[CI] := V[CI] + 3.2;
  end;
  NormalizeVecD(V, IMG_DIM);
  Result := V;
end;

function ReasonText(const R: TRecommendReason): TStr;
begin
  case R of
    rrContent: Result := 'content';
    rrPopular: Result := 'popular';
    rrCollaborative: Result := 'related';
    rrSvd: Result := 'model';
  else
    Result := 'popular';
  end;
end;

{ ---------------- JSON builders ---------------- }
function ItemJsonUnified(const It: TItemInfo; const Score: Double; const Reason: TStr;
  const Codes: TStrArray): TStr;
begin
  Result := '{"kind":"' + JsonEsc(It.Kind) + '","id":"' + JsonEsc(It.Id) +
    '","slug":"' + JsonEsc(It.Slug) +
    '","product":"' + JsonEsc(It.Product) +
    '","title":"' + JsonEsc(It.Title) +
    '","title_en":"' + JsonEsc(It.TitleEn) +
    '","summary":"' + JsonEsc(It.Summary) +
    '","summary_en":"' + JsonEsc(It.SummaryEn) +
    '","category":"' + JsonEsc(It.Category) +
    '","category_name":"' + JsonEsc(It.CategoryName) +
    '","type":"' + JsonEsc(It.TypeName) +
    '","image":"' + JsonEsc(It.Image) +
    '","image_alt":"' + JsonEsc(It.ImageAlt) +
    '","detail_path":"' + JsonEsc(It.DetailPath) +
    '","repo":"' + JsonEsc(It.Repo) +
    '","repo_label":"' + JsonEsc(It.RepoLabel) +
    '","link":"' + JsonEsc(It.Link) +
    '","tag":"' + JsonEsc(It.Tag) +
    '","date":"' + JsonEsc(It.Date) +
    '","score":' + NumJson(Score) +
    ',"reason":"' + JsonEsc(Reason) +
    '","explain_codes":' + StrArrayJson(Codes) + '}';
end;

function ItemJson(const It: TItemInfo; const Score: Double; const Reason: TStr): TStr;
begin
  Result := ItemJsonUnified(It, Score, Reason, []);
end;

function ImageJson(const Img: TImageInfo; const Score: Double; const Reason: TStr;
  const Codes: TStrArray): TStr;
var
  Link: TStr;
begin
  Link := 'gallery.html';
  if Length(Img.Caps) > 0 then
    Link := 'gallery.html?cap=' + Img.Caps[0]
  else if Img.Domain <> '' then
    Link := 'gallery.html?domain=' + Img.Domain;
  Result := '{"kind":"image","id":"' + JsonEsc(Img.Id) +
    '","src":"' + JsonEsc(Img.Src) +
    '","thumb":"' + JsonEsc(Img.Src) +
    '","title":"' + JsonEsc(Img.Title) +
    '","repo":"' + JsonEsc(Img.Repo) +
    '","repo_url":"' + JsonEsc(Img.RepoUrl) +
    '","path":"' + JsonEsc(Img.Path) +
    '","domain":"' + JsonEsc(Img.Domain) +
    '","caps":' + StrArrayJson(Img.Caps) +
    ',"w":' + IntToStr(Img.W) + ',"h":' + IntToStr(Img.H) +
    ',"detail_path":"' + JsonEsc(Link) +
    '","image":"' + JsonEsc(Img.Src) +
    '","category":"' + JsonEsc(Img.Domain) +
    '","score":' + NumJson(Score) +
    ',"reason":"' + JsonEsc(Reason) +
    '","explain_codes":' + StrArrayJson(Codes) + '}';
end;

function ResponseEnvelope(const T0: TDateTime; const Kind, Q, Domain, Ctx, Profile: TStr;
  const Limit: Integer; const ItemsJson: TStr): TStr;
begin
  Result := '{"ok":true,"engine":"Z.Learn.Recommend","runtime":"Object Pascal / Free Pascal",' +
    '"mode":"content+popularity+persona","engine_mode":"rmContent",' +
    '"algo":"content cosine + persona vector + popularity","version":"' + ENGINE_VERSION + '",' +
    '"kind":"' + JsonEsc(Kind) + '","q":"' + JsonEsc(Q) + '","domain":"' + JsonEsc(Domain) +
    '","context":"' + JsonEsc(Ctx) + '","limit":' + IntToStr(Limit) +
    ',"persona":' + PersonaJson(Profile) +
    ',"personas":' + PersonasListJson +
    ',"attribution":{"engine":"Z.Learn.Recommend","runtime":"Object Pascal / Free Pascal",' +
      '"label_en":"Powered by Z-Series Recommendation Engine","label_zh":"Z-Series Recommendation Engine"}' +
    ',"latency_ms":' + IntToStr(Round((Now - T0) * MSecsPerDay)) +
    ',"items":[' + ItemsJson + ']}';
end;

{ ---------------- recommendation: unified content ---------------- }
function HandleUnifiedRecommend(const Kind, Ctx, Q, Domain, Exclude: TStr; Profile, Seed: TStr;
  Limit: Integer): TStr;
var
  T0: TDateTime;
  Cfg: TRecommendConfig;
  E: TRecommendEngine;
  All, Cand: TItemArray;
  I, J, K, P, N, HitIdx, PCount: Integer;
  V, PV, QV: TLVec;
  Rec: TRecommendList;
  QueryItems: TStr;
  Excluded, HasCtx: Boolean;
  ExcList: TStrArray;
  Codes: TStrArray;
  Hay: TStr;
  procedure AddCode(var A: TStrArray; const C: TStr);
  begin
    SetLength(A, Length(A) + 1);
    A[High(A)] := C;
  end;
  procedure AddExcluded(const Value: TStr);
  var
    S, Rest, Cur: TStr;
    P: Integer;
  begin
    Rest := Value;
    while Rest <> '' do
    begin
      P := Pos(UTF8String(','), Rest);
      if P > 0 then
      begin
        Cur := Copy(Rest, 1, P - 1);
        Rest := Copy(Rest, P + 1, Length(Rest));
      end
      else
      begin
        Cur := Rest;
        Rest := '';
      end;
      Cur := Trim(Cur);
      if Cur <> '' then
      begin
        SetLength(ExcList, Length(ExcList) + 1);
        ExcList[High(ExcList)] := Cur;
      end;
    end;
  end;
  function IsExcluded(const It: TItemInfo): Boolean;
  var
    X: Integer;
  begin
    for X := 0 to High(ExcList) do
      if (ExcList[X] = It.Id) or (ExcList[X] = It.Slug) or
         (ExcList[X] = It.Kind + ':' + It.Id) or (ExcList[X] = It.Kind + ':' + It.Slug) then
        Exit(True);
    Result := False;
  end;
  function MatchesCtx(const It: TItemInfo): Boolean;
  begin
    Result := (Ctx <> '') and ((Ctx = It.Id) or (Ctx = It.Slug) or
      (Ctx = It.Kind + ':' + It.Id) or (Ctx = It.Kind + ':' + It.Slug));
  end;
begin
  T0 := Now;
  Profile := NormalizeProfile(Profile);
  if Limit <= 0 then Limit := 4;
  if Limit > 60 then Limit := 60;
  AddExcluded(Exclude);
  All := LoadKind(Kind);
  if Length(All) = 0 then
    Exit(ResponseEnvelope(T0, Kind, Q, Domain, Ctx, Profile, Limit, ''));

  // filter by domain, context exclusion
  SetLength(Cand, 0);
  N := 0;
  for I := 0 to High(All) do
  begin
    if IsExcluded(All[I]) then Continue;
    if (Domain <> '') and (All[I].Category <> Domain) then Continue;
    SetLength(Cand, N + 1);
    Cand[N] := All[I];
    Inc(N);
  end;
  if N = 0 then
    Exit(ResponseEnvelope(T0, Kind, Q, Domain, Ctx, Profile, Limit, ''));

  Cfg := DefaultRecommendConfig;
  Cfg.Mode := rmContent;
  Cfg.TopN := Limit;
  Cfg.ContentWeight := 0.76;
  Cfg.PopularityWeight := 0.24;
  Cfg.CollaborativeWeight := 0.0;
  Cfg.SvdWeight := 0.0;

  E := TRecommendEngine.Create(Cfg);
  try
    E.SetImplicit(True);
    for I := 0 to N - 1 do
    begin
      V := BuildItemFeature(Cand[I]);
      E.SetItemFeatures(I + 1, V);
    end;
    for I := 0 to N - 1 do
    begin
      PCount := Cand[I].Popularity;
      if PCount > 16 then PCount := 16;
      if PCount < 2 then PCount := 2;
      for J := 1 to PCount do
        E.AddRating(3000 + I * 20 + J, I + 1, 1.0);
    end;
    // Persona preference pseudo item (always active; default persona included)
    PV := BuildPersonaFeature(Profile);
    E.SetItemFeatures(PSEUDO_PERSONA_ID, PV);
    E.AddRating(1, PSEUDO_PERSONA_ID, 1.0);
    // Optional context feedback
    HasCtx := False;
    if Ctx <> '' then
    begin
      for I := 0 to N - 1 do
        if MatchesCtx(Cand[I]) then
        begin
          E.AddRating(1, I + 1, 1.0);
          HasCtx := True;
        end;
    end;
    // Query / domain pseudo item
    if (Trim(Q) <> '') or (Domain <> '') then
    begin
      QV := BuildQueryFeature(Q, Domain);
      if VecNormD(QV, FEATURE_DIM) > 1E-9 then
      begin
        E.SetItemFeatures(PSEUDO_QUERY_ID, QV);
        E.AddRating(1, PSEUDO_QUERY_ID, 1.0);
      end;
    end;
    E.Fit;
    Rec := E.Recommend(1, Limit);

    QueryItems := '';
    for I := 0 to High(Rec) do
    begin
      if (Rec[I].ItemID < 1) or (Rec[I].ItemID > N) then Continue;
      HitIdx := Rec[I].ItemID - 1;
      Codes := nil;
      AddCode(Codes, 'profile:' + Profile);
      if (Domain <> '') and (Cand[HitIdx].Category = Domain) then
        AddCode(Codes, 'domain_match');
      if (Trim(Q) <> '') then
      begin
        Hay := LowerCase(Cand[HitIdx].Title + ' ' + Cand[HitIdx].Product + ' ' + Cand[HitIdx].Summary);
        if Pos(LowerCase(Trim(Q)), Hay) > 0 then AddCode(Codes, 'query_match');
      end;
      if HasCtx then AddCode(Codes, 'context_related');
      if Rec[I].Reason = rrContent then AddCode(Codes, 'content_similar')
      else AddCode(Codes, ReasonText(Rec[I].Reason));
      if QueryItems <> '' then QueryItems := QueryItems + ',';
      QueryItems := QueryItems + ItemJsonUnified(Cand[HitIdx], Rec[I].Score, ReasonText(Rec[I].Reason), Codes);
    end;
    Result := ResponseEnvelope(T0, Kind, Q, Domain, Ctx, Profile, Limit, QueryItems);
  finally
    E.Free;
  end;
end;

{ ---------------- recommendation: gallery images ---------------- }
function HandleImageRecommend(const Q, Domain, Cap, Repo, Exclude: TStr; Profile, Seed: TStr;
  Limit: Integer): TStr;
var
  T0: TDateTime;
  Cfg: TRecommendConfig;
  E: TRecommendEngine;
  Cand, Hits: TIntArray;
  HitScores: array of Double;
  HitReasons: array of TRecommendReason;
  I, J, K, P, N, EngineTop, StartIdx, OutCount, ImgIdx: Integer;
  V, QV: TLVec;
  Rec: TRecommendList;
  Excluded: Boolean;
  Codes: TStrArray;
  QueryItems, Hay, QLow, Ex: TStr;
  ExcList: TStrArray;
  function ImageAllowed(const Img: TImageInfo): Boolean;
  var
    X: Integer;
  begin
    if Domain <> '' then
      if Img.Domain <> Domain then Exit(False);
    if Repo <> '' then
      if Img.Repo <> Repo then Exit(False);
    if Cap <> '' then
      if not StrArrayContains(Img.Caps, Cap) then Exit(False);
    if Exclude <> '' then
    begin
      if (Exclude = Img.Id) then Exit(False);
      for X := 1 to Length(Exclude) do ;
    end;
    if QLow <> '' then
    begin
      Hay := LowerCase(Img.Repo + ' ' + Img.Title + ' ' + Img.Path + ' ' + Img.Domain);
      for X := 0 to High(Img.Caps) do Hay := Hay + ' ' + LowerCase(Img.Caps[X]);
      if Pos(QLow, Hay) <= 0 then Exit(False);
    end;
    Result := True;
  end;
begin
  T0 := Now;
  Profile := NormalizeProfile(Profile);
  if Limit <= 0 then Limit := 36;
  if Limit > 3000 then Limit := 3000;
  QLow := LowerCase(Trim(Q));

  // parse comma-separated exclude image ids
  Ex := Exclude;
  while Ex <> '' do
  begin
    P := Pos(UTF8String(','), Ex);
    if P > 0 then
    begin
      SetLength(ExcList, Length(ExcList) + 1);
      ExcList[High(ExcList)] := Trim(Copy(Ex, 1, P - 1));
      Ex := Copy(Ex, P + 1, Length(Ex));
    end
    else
    begin
      SetLength(ExcList, Length(ExcList) + 1);
      ExcList[High(ExcList)] := Trim(Ex);
      Ex := '';
    end;
  end;

  SetLength(Cand, 0);
  N := 0;
  for I := 0 to High(FImages) do
  begin
    if not ImageAllowed(FImages[I]) then Continue;
    if Length(ExcList) > 0 then
    begin
      Excluded := False;
      for J := 0 to High(ExcList) do
        if (ExcList[J] <> '') and (ExcList[J] = FImages[I].Id) then Excluded := True;
      if Excluded then Continue;
    end;
    SetLength(Cand, N + 1);
    Cand[N] := I;
    Inc(N);
  end;
  if N = 0 then
    Exit(ResponseEnvelope(T0, 'image', Q, Domain, '', Profile, Limit, ''));

  EngineTop := Limit;
  if (Seed <> '') and (Limit < 60) then
  begin
    EngineTop := Limit * 8;
    if EngineTop < 24 then EngineTop := 24;
  end;
  if EngineTop > N then EngineTop := N;
  if EngineTop < 1 then EngineTop := 1;

  Cfg := DefaultRecommendConfig;
  Cfg.Mode := rmContent;
  Cfg.TopN := EngineTop;
  Cfg.ContentWeight := 0.73;
  Cfg.PopularityWeight := 0.27;
  Cfg.CollaborativeWeight := 0.0;
  Cfg.SvdWeight := 0.0;

  E := TRecommendEngine.Create(Cfg);
  try
    E.SetImplicit(True);
    for I := 0 to N - 1 do
      E.SetItemFeatures(I + 1, FImageVecs[Cand[I]]);
    for I := 0 to N - 1 do
    begin
      P := 3 + Integer(HashFNV(FImages[Cand[I]].Id) mod 5);
      for J := 1 to P do
        E.AddRating(5000 + I * 10 + J, I + 1, 1.0);
    end;
    QV := BuildImageQueryFeature(Profile, Q, Domain, Cap, Repo);
    E.SetItemFeatures(PSEUDO_PERSONA_ID, QV);
    E.AddRating(1, PSEUDO_PERSONA_ID, 1.0);
    E.Fit;
    Rec := E.Recommend(1, EngineTop);

    SetLength(Hits, 0);
    SetLength(HitScores, 0);
    SetLength(HitReasons, 0);
    for I := 0 to High(Rec) do
    begin
      if (Rec[I].ItemID < 1) or (Rec[I].ItemID > N) then Continue;
      K := Length(Hits);
      SetLength(Hits, K + 1);
      SetLength(HitScores, K + 1);
      SetLength(HitReasons, K + 1);
      Hits[K] := Cand[Rec[I].ItemID - 1];
      HitScores[K] := Rec[I].Score;
      HitReasons[K] := Rec[I].Reason;
    end;
    if Length(Hits) = 0 then
      Exit(ResponseEnvelope(T0, 'image', Q, Domain, '', Profile, Limit, ''));

    StartIdx := 0;
    if Seed <> '' then
      StartIdx := Integer(HashFNV(Seed) mod Cardinal(Length(Hits)));
    OutCount := Limit;
    if OutCount > Length(Hits) then OutCount := Length(Hits);
    QueryItems := '';
    for I := 0 to OutCount - 1 do
    begin
      K := (StartIdx + I) mod Length(Hits);
      ImgIdx := Hits[K];
      SetLength(Codes, 0);
      SetLength(Codes, Length(Codes) + 1);
      Codes[High(Codes)] := 'profile:' + Profile;
      if (Domain <> '') and (FImages[ImgIdx].Domain = Domain) then
      begin
        SetLength(Codes, Length(Codes) + 1);
        Codes[High(Codes)] := 'domain_match';
      end;
      if Cap <> '' then
      begin
        SetLength(Codes, Length(Codes) + 1);
        Codes[High(Codes)] := 'category_match';
      end;
      if QLow <> '' then
      begin
        SetLength(Codes, Length(Codes) + 1);
        Codes[High(Codes)] := 'query_match';
      end;
      if HitReasons[K] = rrContent then
      begin
        SetLength(Codes, Length(Codes) + 1);
        Codes[High(Codes)] := 'content_similar';
      end
      else
      begin
        SetLength(Codes, Length(Codes) + 1);
        Codes[High(Codes)] := ReasonText(HitReasons[K]);
      end;
      if QueryItems <> '' then QueryItems := QueryItems + ',';
      QueryItems := QueryItems + ImageJson(FImages[ImgIdx], HitScores[K], ReasonText(HitReasons[K]), Codes);
    end;
    Result := ResponseEnvelope(T0, 'image', Q, Domain, '', Profile, Limit, QueryItems);
  finally
    E.Free;
  end;
end;

function HandleRecommend(const Kind, Ctx, Q, Domain, Cap, Repo, Exclude, Profile, Seed: TStr;
  Limit: Integer): TStr;
var
  K: TStr;
begin
  K := LowerCase(Trim(Kind));
  if (K = '') then K := 'capability';
  if (K = 'cap') or (K = 'caps') or (K = 'capabilities') then K := 'capability'
  else if (K = 'solutions') then K := 'solution'
  else if (K = 'projects') then K := 'project'
  else if (K = 'updates') or (K = 'news') then K := 'update'
  else if (K = 'image') or (K = 'images') or (K = 'gallery') or (K = 'screenshots') then K := 'image'
  else if (K = 'mixed') then K := 'all'
  else if (K <> 'capability') and (K <> 'solution') and (K <> 'project') and (K <> 'update') and (K <> 'all') then K := 'capability';
  if K = 'image' then
    Result := HandleImageRecommend(Q, Domain, Cap, Repo, Exclude, Profile, Seed, Limit)
  else
    Result := HandleUnifiedRecommend(K, Ctx, Q, Domain, Exclude, Profile, Seed, Limit);
end;

{ ---------------- search ---------------- }
function ItemHaystack(const It: TItemInfo): TStr;
var
  I: Integer;
begin
  Result := It.Product + ' ' + It.Title + ' ' + It.TitleEn + ' ' + It.Summary + ' ' +
    It.CategoryName + ' ' + It.Category + ' ' + It.TypeName + ' ' + It.Id;
  for I := 0 to High(It.Keywords) do
    Result := Result + ' ' + It.Keywords[I];
end;

function HandleSearch(const Q: TStr; Limit: Integer): TStr;
type
  TSearchHit = record
    Idx: Integer;
    Score: Double;
  end;
var
  Hits: array of TSearchHit;
  I, J, Cnt: Integer;
  QLow, Hay: TStr;
  Score: Double;
  Tmp: TSearchHit;
  QueryItems: TStr;
begin
  if Limit <= 0 then Limit := 10;
  if Limit > 50 then Limit := 50;
  SetLength(Hits, Length(FItems));
  QLow := LowerCase(Trim(Q));
  for I := 0 to High(FItems) do
  begin
    Hay := LowerCase(ItemHaystack(FItems[I]));
    Score := 0;
    if QLow = '' then
      Score := 100.0 - I * 0.01
    else
    begin
      if Pos(QLow, LowerCase(FItems[I].Product)) > 0 then Score := Score + 12;
      if Pos(QLow, LowerCase(FItems[I].Title)) > 0 then Score := Score + 9;
      if Pos(QLow, LowerCase(FItems[I].Summary)) > 0 then Score := Score + 4;
      if Pos(QLow, Hay) > 0 then Score := Score + 6;
    end;
    Hits[I].Idx := I;
    Hits[I].Score := Score;
  end;
  for I := 0 to High(Hits) - 1 do
    for J := I + 1 to High(Hits) do
      if Hits[J].Score > Hits[I].Score then
      begin
        Tmp := Hits[I];
        Hits[I] := Hits[J];
        Hits[J] := Tmp;
      end;
  Cnt := 0;
  QueryItems := '';
  for I := 0 to High(Hits) do
  begin
    if (QLow <> '') and (Hits[I].Score <= 0) then Break;
    if Cnt >= Limit then Break;
    Inc(Cnt);
    if QueryItems <> '' then QueryItems := QueryItems + ',';
    QueryItems := QueryItems + ItemJson(FItems[Hits[I].Idx], Hits[I].Score, 'search');
  end;
  Result := '{"ok":true,"engine":"zsite_engine","runtime":"Object Pascal / Free Pascal",' +
    '"version":"' + ENGINE_VERSION + '","q":"' + JsonEsc(Q) +
    '","count":' + IntToStr(Cnt) + ',"items":[' + QueryItems + ']}';
end;

{ ---------------- site live data ---------------- }
function ReadSiteFile(const Name: string; out Content: TStr): Boolean;
var
  P: string;
begin
  P := IncludeTrailingPathDelimiter(FSiteDataDir) + Name;
  Content := ReadFileUtf8(P);
  Result := Content <> '';
end;

function HandleSiteData: TStr;
var
  MetaS, ProjS, UpdS, LiveS: TStr;
  HasMeta, HasProj, HasUpd, HasLive: Boolean;
begin
  HasMeta := ReadSiteFile('meta.json', MetaS);
  HasProj := ReadSiteFile('projects.json', ProjS);
  HasUpd := ReadSiteFile('updates.json', UpdS);
  HasLive := ReadSiteFile('live.json', LiveS);
  if not (HasMeta or HasProj or HasUpd or HasLive) then
  begin
    Result := '{"available":false,"meta":null,"projects":{"items":[]},"updates":{"items":[]},"live":null}';
    Exit;
  end;
  Result := '{"available":true,';
  if HasMeta then Result := Result + '"meta":' + Trim(MetaS) + ',' else Result := Result + '"meta":null,';
  if HasProj then Result := Result + '"projects":' + Trim(ProjS) + ',' else Result := Result + '"projects":{"items":[]},';
  if HasUpd then Result := Result + '"updates":' + Trim(UpdS) + ',' else Result := Result + '"updates":{"items":[]},';
  if HasLive then Result := Result + '"live":' + Trim(LiveS) else Result := Result + '"live":null';
  Result := Result + '}';
end;

function HandleSiteNamed(const Name: string): TStr;
var
  Content: TStr;
begin
  if not ReadSiteFile(Name, Content) then
  begin
    Result := '{"ok":false,"error":"not found"}';
    Exit;
  end;
  Result := Content;
end;

{ ---------------- HTTP routes ---------------- }
procedure TEngineHttp.HandleRequest(Sender: TObject;
  var ARequest: TFPHTTPConnectionRequest;
  var AResponse: TFPHTTPConnectionResponse);
var
  Path, Q, Ctx, Domain, Exc, Kind, Cap, Repo, Profile, Seed: TStr;
  Limit: Integer;
  S: string;
begin
  Path := UTF8String(ARequest.PathInfo);
  if Path = '' then
    Path := UTF8String(ARequest.URL);
  S := string(Path);
  AResponse.ContentType := 'application/json; charset=utf-8';
  AResponse.CacheControl := 'no-store';
  AResponse.Code := 200;

  if (ARequest.Method <> 'GET') and (ARequest.Method <> 'HEAD') then
  begin
    AResponse.Code := 405;
    AResponse.Content := '{"ok":false,"error":"method not allowed"}';
    Exit;
  end;

  try
    if (Path = '/health') or (Path = '/api/health') then
    begin
      AResponse.Content := '{"ok":true,"service":"' + ENGINE_NAME + '","version":"' + ENGINE_VERSION +
        '","engine":"Z.Learn.Recommend","runtime":"Object Pascal / Free Pascal","catalog_items":' +
        IntToStr(Length(FItems)) + ',"gallery_items":' + IntToStr(Length(FImages)) + ',"personas":5}';
      Exit;
    end;

    if Path = '/api/personas' then
    begin
      AResponse.Content := '{"ok":true,"engine":"Z.Learn.Recommend","default":"' + PERSONA_DEFAULT +
        '","personas":' + PersonasListJson + '}';
      Exit;
    end;

    if Path = '/api/recommend' then
    begin
      Kind := RawUtf8(ARequest.QueryFields.Values['kind']);
      Q := RawUtf8(ARequest.QueryFields.Values['q']);
      Ctx := RawUtf8(ARequest.QueryFields.Values['context']);
      Domain := RawUtf8(ARequest.QueryFields.Values['domain']);
      if Domain = '' then Domain := RawUtf8(ARequest.QueryFields.Values['category']);
      Cap := RawUtf8(ARequest.QueryFields.Values['cap']);
      Repo := RawUtf8(ARequest.QueryFields.Values['repo']);
      Exc := RawUtf8(ARequest.QueryFields.Values['exclude']);
      Profile := NormalizeProfile(RawUtf8(ARequest.QueryFields.Values['profile']));
      Seed := RawUtf8(ARequest.QueryFields.Values['seed']);
      Limit := StrToIntDef(string(ARequest.QueryFields.Values['limit']), 4);
      AResponse.Content := HandleRecommend(Kind, Ctx, Q, Domain, Cap, Repo, Exc, Profile, Seed, Limit);
      Exit;
    end;

    if Path = '/api/search' then
    begin
      Q := RawUtf8(ARequest.QueryFields.Values['q']);
      Limit := StrToIntDef(string(ARequest.QueryFields.Values['limit']), 10);
      AResponse.Content := HandleSearch(Q, Limit);
      Exit;
    end;

    if Path = '/api/site/data' then
    begin
      AResponse.Content := HandleSiteData;
      Exit;
    end;

    if (Path = '/api/site/projects.json') or (Path = '/api/site/updates.json') or
       (Path = '/api/site/meta.json') or (Path = '/api/site/live.json') then
    begin
      AResponse.Content := HandleSiteNamed(string(Copy(Path, 11, Length(Path))));
      Exit;
    end;

    if Path = '/api/site/community.json' then
    begin
      AResponse.Content := HandleSiteNamed('live.json');
      Exit;
    end;

    AResponse.Code := 404;
    AResponse.Content := '{"ok":false,"error":"not found","path":"' + JsonEsc(Path) + '"}';
  except
    on E: Exception do
    begin
      AResponse.Code := 500;
      AResponse.Content := '{"ok":false,"error":"' + JsonEsc(UTF8String(E.Message)) + '"}';
    end;
  end;
end;

{ ---------------- self check ---------------- }
procedure RunCheck(const ProbeQ, ProbeCtx: TStr);
var
  J: TStr;
begin
  J := HandleRecommend('all', ProbeCtx, ProbeQ, '', '', '', '', 'explorer', '', 3);
  Writeln('check_ok catalog_items=', Length(FItems), ' gallery_items=', Length(FImages),
    ' response_bytes=', Length(J));
  Writeln('check_top=', Copy(string(J), 1, 360));
end;

{ ---------------- main ---------------- }
var
  I: Integer;
  Arg, PortVal: string;
  PortNo: Integer;
  Server: TLocalHttpServer;
  HttpHandler: TEngineHttp;
  CatalogPath: string;
  DoCheck: Boolean;
  CheckQ, CheckCtx: TStr;
begin
  PortNo := 18090;
  FDataDir := 'data';
  FSiteDataDir := '..\zforum\data\site-data';
  DoCheck := False;
  CheckQ := 'tts';
  CheckCtx := '';

  I := 1;
  while I <= ParamCount do
  begin
    Arg := ParamStr(I);
    if Arg = '--port' then
    begin
      Inc(I);
      PortVal := ParamStr(I);
      PortNo := StrToIntDef(PortVal, 18090);
    end
    else if Arg = '--data' then
    begin
      Inc(I);
      FDataDir := ParamStr(I);
    end
    else if Arg = '--site-data' then
    begin
      Inc(I);
      FSiteDataDir := ParamStr(I);
    end
    else if Arg = '--check' then
      DoCheck := True
    else if Arg = '--q' then
    begin
      Inc(I);
      CheckQ := UTF8String(ParamStr(I));
    end
    else if Arg = '--context' then
    begin
      Inc(I);
      CheckCtx := UTF8String(ParamStr(I));
    end
    else if (Arg = '--version') or (Arg = '-v') then
    begin
      Writeln(ENGINE_NAME, ' ', ENGINE_VERSION, ' (Object Pascal / Free Pascal, Z.Learn.Recommend)');
      Halt(0);
    end
    else if (Arg = '--help') or (Arg = '-h') then
    begin
      Writeln('usage: zsite_engine [--port 18090] [--data DIR] [--site-data DIR] [--check]');
      Halt(0);
    end;
    Inc(I);
  end;

  CatalogPath := IncludeTrailingPathDelimiter(FDataDir) + 'catalog.json';
  if not FileExists(CatalogPath) then
  begin
    if FileExists(IncludeTrailingPathDelimiter(FDataDir) + '..\catalog.json') then
      CatalogPath := IncludeTrailingPathDelimiter(FDataDir) + '..\catalog.json';
  end;
  LoadCatalog(CatalogPath);
  LoadGalleryIndex(IncludeTrailingPathDelimiter(FDataDir) + 'gallery-index.json');

  if DoCheck then
  begin
    RunCheck(CheckQ, CheckCtx);
    Halt(0);
  end;

  Server := TLocalHttpServer.Create(nil);
  HttpHandler := TEngineHttp.Create;
  try
    Server.Address := '127.0.0.1';
    Server.Port := Word(PortNo);
    Server.Threaded := True;
    Server.QueueSize := 64;
    Server.OnRequest := HttpHandler.HandleRequest;
    Server.Active := True;
    Writeln('zsite_engine ', ENGINE_VERSION, ' listening on 127.0.0.1:', PortNo,
      ' data=', FDataDir, ' site_data=', FSiteDataDir, ' catalog_items=', Length(FItems),
      ' gallery_items=', Length(FImages));
    Flush(Output);
    while Server.Active do
      Sleep(200);
  finally
    Server.Active := False;
    Server.Free;
    HttpHandler.Free;
  end;
end.