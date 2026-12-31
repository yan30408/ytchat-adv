use strict;
#use warnings;
use utf8;
use open ":utf8";
use open ":std";
use Fcntl;
use Encode qw/encode decode/;
use JSON::PP;
use MIME::Base64 qw/encode_base64 decode_base64/;

###################
### 書き込み処理

my $log_pre_max = 50;
my $dir = "./room/$::in{'room'}/";

if($::in{'room'} eq ''){ error "ルームIDがありません"; }
if($::in{'logKey'} eq ''){ error "ログKeyがありません"; }
if(!-d "room/".$::in{'room'}){ error "ルームがありません"; }
if(!$::in{'system'}){
  if($::in{'userId'} eq ''){ error "送信者が不明です"; }
  if($::in{'comm'} eq ''){ error "発言がありません"; }
}

if($::in{base64mode}){
  foreach (keys %::in) {
    if($_ eq 'comm'){
      $::in{$_} = decode('utf8', decode_base64($::in{$_}) );
    }
    else {
      $::in{$_} = decode('utf8', $::in{$_});
    }
    $::in{$_} = escapeBracket($::in{$_});
    $::in{$_} =~ s/\\/&#92;/g;
  }
}
else {
  foreach (keys %::in) {
    $::in{$_} = decode('utf8', $::in{$_});
    $::in{$_} = escapeBracket($::in{$_});
    $::in{$_} =~ s/\\/&#92;/g;
  }
}

my @adds;

my @status = $::in{'status'} ? (split(' &lt;&gt; ', $::in{'status'}))
           : ();
sub is_reserved_unit_status_name {
  my $name = shift;
  return 0 if !defined $name;
  $name =~ s/^\s+|\s+$//g;
  return $name =~ /\A(?:ownerUserId|owenerUserId)\z/i ? 1 : 0;
}
@status = grep { !is_reserved_unit_status_name($_) } @status;
my @stt_commands = map { quotemeta $_; } @status;
my $stt_commands = join('|', @stt_commands);

my %statusSecretInput = ();
if ($::in{'statusSecret'}) {
  eval {
    my $decoded = decode_json(encode('utf8', $::in{'statusSecret'}));
    %statusSecretInput = %{$decoded} if ref $decoded eq 'HASH';
  };
}
my $statusSecretProvided = exists $::in{'statusSecret'};
sub normalize_status_visibility {
  my $raw = shift;
  return 'unknown' if defined $raw && $raw eq 'unknown';
  return 'secret' if defined $raw && ($raw eq 'secret' || $raw eq '1' || $raw eq 1 || $raw eq 'true');
  return 'public';
}
foreach my $key (keys %statusSecretInput) {
  if (is_reserved_unit_status_name($key)) {
    delete $statusSecretInput{$key};
    next;
  }
  $statusSecretInput{$key} = normalize_status_visibility($statusSecretInput{$key});
}
my $memoVisibilityProvided = exists $::in{'memoVisibility'};
my $memoVisibilityInput = $memoVisibilityProvided ? normalize_status_visibility($::in{'memoVisibility'}) : undef;

my @dx3_modifier_fields = ('ダイス修正', 'c値修正', '達成値修正', '攻撃力修正');

sub normalize_dx3_modifier_value {
  my $raw = shift;
  my $value = defined $raw ? "$raw" : '0';
  $value =~ s/^\s+|\s+$//g;
  return 0 if $value !~ /\A[+-]?\d+\z/;
  return int($value);
}

sub make_default_dx3_modifiers {
  my %temporary = map { $_ => 0 } @dx3_modifier_fields;
  my %permanent = map { $_ => 0 } @dx3_modifier_fields;
  return {'temporary' => \%temporary, 'permanent' => \%permanent};
}

sub normalize_dx3_round_check_scope {
  my $raw = shift;
  my $text = defined $raw ? lc("$raw") : '';
  return 'scene' if $text eq 'scene';
  return 'scenario' if $text eq 'scenario';
  return 'round';
}

sub normalize_dx3_round_check_limit {
  my $raw = shift;
  my $value = defined $raw ? "$raw" : '';
  $value =~ s/^\s+|\s+$//g;
  return 1 if $value !~ /\A\d+\z/;
  return int($value);
}

sub normalize_dx3_round_check_apply_erbe {
  my $raw = shift;
  my $text = defined $raw ? lc("$raw") : '';
  return 1 if $text eq '1' || $text eq 'true' || $text eq 'on' || $text eq 'yes';
  return 0;
}

sub parse_dx3_round_check_rule_token {
  my $raw = shift;
  my $token = defined $raw ? "$raw" : '';
  $token =~ s/^\s+|\s+$//g;
  $token =~ s/\s+//g;
  return undef if $token eq '';

  if ($token =~ /^r$/i) {
    return {
      'scope' => 'round',
      'limit' => 1,
      'applyErbe' => 0,
    };
  }

  if ($token =~ /^([sS])(\d+)(?:([Ee]?[Ll][Vv]))?$/) {
    my $scope_token = $1;
    my $limit = int($2);
    $limit = 0 if $limit < 0;
    return {
      'scope' => ($scope_token eq 's' ? 'scene' : 'scenario'),
      'limit' => $limit,
      'applyErbe' => defined $3 ? 1 : 0,
    };
  }

  if ($token =~ /^([sS])[Ee][Ll][Vv]$/) {
    my $scope_token = $1;
    return {
      'scope' => ($scope_token eq 's' ? 'scene' : 'scenario'),
      'limit' => 1,
      'applyErbe' => 1,
    };
  }

  return undef;
}

sub parse_legacy_dx3_round_check_rule {
  my $raw_label = shift;
  my $label = defined $raw_label ? "$raw_label" : '';
  my $normalized = $label;
  $normalized =~ s/^\s+|\s+$//g;

  if ($normalized =~ /^(.*?)\s*\/\s*([Rr]|[sS]\s*(?:\d+\s*(?:[Ee]?[Ll][Vv])?|[Ee][Ll][Vv]))\s*$/) {
    my $head_label = defined $1 ? $1 : '';
    my $rule_token = defined $2 ? $2 : '';
    $head_label =~ s/^\s+|\s+$//g;
    my $rule = parse_dx3_round_check_rule_token($rule_token);
    if (defined $rule && $head_label ne '') {
      return {
        'scope' => $rule->{'scope'},
        'limit' => $rule->{'limit'},
        'applyErbe' => $rule->{'applyErbe'},
        'displayLabel' => $head_label,
      };
    }
  }

  if ($normalized =~ /^([RrSs])\s*([0-9]+(?:\s*(?:[Ee]?[Ll][Vv]))?|[Ee][Ll][Vv])\b(?:\s*[:：]\s*|\s+)?(.*)$/) {
    my $prefix = defined $1 ? $1 : '';
    my $rule_body = defined $2 ? $2 : '';
    my $tail_label = defined $3 ? $3 : '';
    $tail_label =~ s/^\s+|\s+$//g;
    my $rule = parse_dx3_round_check_rule_token($prefix . $rule_body);
    if (defined $rule) {
      return {
        'scope' => $rule->{'scope'},
        'limit' => $rule->{'limit'},
        'applyErbe' => $rule->{'applyErbe'},
        'displayLabel' => ($tail_label ne '' ? $tail_label : $normalized),
      };
    }
  }

  return {
    'scope' => 'round',
    'limit' => 1,
    'applyErbe' => 0,
    'displayLabel' => $normalized,
  };
}

sub normalize_dx3_round_checks {
  my $raw = shift;
  my @normalized = ();
  return \@normalized if ref($raw) ne 'ARRAY';

  foreach my $item (@$raw) {
    if (ref($item) eq 'HASH') {
      my $label = defined $item->{'label'} ? "$item->{'label'}" : '';
      my $legacy = parse_legacy_dx3_round_check_rule($label);
      my $scope = exists $item->{'scope'}
          ? normalize_dx3_round_check_scope($item->{'scope'})
          : normalize_dx3_round_check_scope($legacy->{'scope'});
      my $limit =
          ($scope eq 'round')
            ? 1
            : normalize_dx3_round_check_limit(exists $item->{'limit'} ? $item->{'limit'} : $legacy->{'limit'});
      my $apply_erbe =
          ($scope eq 'round')
            ? 0
            : normalize_dx3_round_check_apply_erbe(
                exists $item->{'applyErbe'}
                  ? $item->{'applyErbe'}
                  : $legacy->{'applyErbe'}
              );

      my $checked_raw = $item->{'checked'};
      my $checked_text = defined $checked_raw ? lc("$checked_raw") : '';
      my $checked =
          (defined $checked_raw &&
            ($checked_text eq '1' || $checked_text eq 'true' || $checked_text eq 'on' || $checked_text eq 'yes'))
          ? 1
          : 0;

      my $used_raw = exists $item->{'used'} ? $item->{'used'} : undef;
      my $used =
          (defined $used_raw && "$used_raw" =~ /\A\d+\z/)
            ? int($used_raw)
            : ($checked ? 1 : 0);
      if ($used < 0) {
        $used = 0;
      }

      if ($scope eq 'round') {
        $used = 1 if $used > 1;
      }

      if (!exists $item->{'scope'} && !exists $item->{'limit'} && !exists $item->{'applyErbe'}) {
        $label = $legacy->{'displayLabel'};
      }

      push(
        @normalized,
        {
          'label' => $label,
          'scope' => $scope,
          'limit' => $limit,
          'applyErbe' => $apply_erbe,
          'used' => $used,
          'checked' => $used > 0 ? 1 : 0,
        }
      );
    }
    elsif (defined $item) {
      my $legacy = parse_legacy_dx3_round_check_rule($item);
      push(
        @normalized,
        {
          'label' => "$legacy->{'displayLabel'}",
          'scope' => normalize_dx3_round_check_scope($legacy->{'scope'}),
          'limit' => normalize_dx3_round_check_limit($legacy->{'limit'}),
          'applyErbe' => normalize_dx3_round_check_apply_erbe($legacy->{'applyErbe'}),
          'used' => 0,
          'checked' => 0,
        }
      );
    }
  }

  return \@normalized;
}

sub normalize_dx3_round_checks_visibility {
  my $raw = shift;
  return 'hide' if defined $raw && ($raw eq 'hide' || $raw eq 'hidden' || $raw eq '0' || $raw eq 0 || $raw eq 'false');
  return 'show';
}

sub normalize_dx3_round_checks_limit_visibility {
  my $raw = shift;
  return 'hide' if defined $raw && ($raw eq 'hide' || $raw eq 'hidden' || $raw eq '0' || $raw eq 0 || $raw eq 'false');
  return 'show';
}

sub normalize_dx3_modifiers {
  my $raw = shift;
  my $normalized = make_default_dx3_modifiers();
  return $normalized if ref($raw) ne 'HASH';

  foreach my $column ('temporary', 'permanent') {
    next if ref($raw->{$column}) ne 'HASH';
    foreach my $label (@dx3_modifier_fields) {
      $normalized->{$column}{$label} = normalize_dx3_modifier_value($raw->{$column}{$label});
    }
  }

  return $normalized;
}

sub encode_dx3_json_base64 {
  my $value = shift;
  return encode_base64(encode_json($value), '');
}

my $dx3RoundChecksInput;
my $dx3RoundChecksVisibilityInput;
my $dx3RoundChecksLimitVisibilityInput;
my $dx3ModifiersInput;
if ($::in{'game'} eq 'dx3') {
  if (exists $::in{'roundChecks'} && $::in{'roundChecks'} ne '') {
    eval {
      my $decoded = decode_json(encode('utf8', $::in{'roundChecks'}));
      $dx3RoundChecksInput = normalize_dx3_round_checks($decoded);
    };
  }
  if (exists $::in{'roundChecksVisibility'}) {
    $dx3RoundChecksVisibilityInput = normalize_dx3_round_checks_visibility($::in{'roundChecksVisibility'});
  }
  if (exists $::in{'roundChecksLimitVisibility'}) {
    $dx3RoundChecksLimitVisibilityInput = normalize_dx3_round_checks_limit_visibility($::in{'roundChecksLimitVisibility'});
  }
  if (exists $::in{'modifiers'} && $::in{'modifiers'} ne '') {
    eval {
      my $decoded = decode_json(encode('utf8', $::in{'modifiers'}));
      $dx3ModifiersInput = normalize_dx3_modifiers($decoded);
    };
  }
}

$::in{'name'} =~ s/!SYSTEM/$::in{'player'}/;

# 入退室処理 ----------
if($::in{'system'} eq 'enter'){
  if($::in{'player'} eq ''){ error('名前を入力してください') }
  $::in{'name'} = "!SYSTEM";
  $::in{'comm'} = "<b><c:$::in{'color'}>$::in{'player'}</c></b>が入室しました";
  $::in{'comm'} = escapeBracket($::in{'comm'});
  delete $::in{'color'};
  memberEdit('enter', $::in{'player'}, $::in{'userId'});
}
elsif($::in{'system'} eq 'exit'){
  $::in{'name'} = "!SYSTEM";
  $::in{'comm'} = "<b><c:$::in{'color'}>$::in{'player'}</c></b>が退室しました";
  $::in{'comm'} = escapeBracket($::in{'comm'});
  delete $::in{'color'};
  memberEdit('exit', $::in{'player'}, $::in{'userId'});
}
else {
  memberEdit('enter', $::in{'player'}, $::in{'userId'});
  # ラウンド処理 ----------
  if($::in{'comm'} =~ s<^/round([+\-=][0-9]+|reset)(?:\s|$)><>i){
    my $num = roundChange($1);
    $::in{'name'} = "!SYSTEM";
    $::in{'comm'} = "ラウンド".($num?" $num" : 'をリセット');
    $::in{'system'} = "round:".$num;
    delete $::in{'address'};
  }
  # トピック処理 ----------
  elsif($::in{'comm'} =~ s<^/topic(\s|$)><>i){
    topicEdit($::in{'comm'});
    $::in{'tab'} = '1';
    $::in{'system'} = 'topic';
    $::in{'name'} = "!SYSTEM";
    $::in{'info'} = "$::in{'comm'}";
    $::in{'comm'} = "トピックを".($::in{'info'} ? "変更" : "削除")." by $::in{'player'}";
    delete $::in{'color'};
    delete $::in{'address'};
  }
  # マップ ----------
  elsif($::in{'comm'} =~ s<^/map(\s|$)><>i){
    mapEdit($::in{'comm'});
    $::in{'system'} = 'map';
    $::in{'name'} = "!SYSTEM";
    $::in{'info'} = "$::in{'comm'}";
    $::in{'comm'} = "マップ状態を更新 by $::in{'player'}";
    delete $::in{'color'};
    delete $::in{'address'};
  }
  # メモ処理 ----------
  elsif($::in{'comm'} =~ s<^/memo([0-9]*)(\s|$)><>i){
    my $new = $1 eq '' ? 1 : 0;
    error('メモの内容がありません。') if ($new && !$::in{'comm'});
    my $num = memoEdit($1, $::in{'comm'});
    $::in{'tab'} = '1';
    $::in{'system'} = 'memo:'.$num;
    $::in{'name'} = "!SYSTEM";
    $::in{'info'} = "$::in{'comm'}";
    $::in{'comm'} = "共有メモ".($num+1).'を'. ($new ? '追加' : ($::in{'info'} ? '更新' : "削除")) ." by $::in{'player'}";
    delete $::in{'address'};
  }
  # 挿絵 ----------
  elsif($::in{'comm'} =~ s<^/insert\s+(https?://.+)><>i){
    my $url = $1;
    $::in{'system'} = 'image';
    $::in{'comm'} = '';
    $::in{'info'} = $url;
  }
  # BGMリセット処理 ----------
  elsif($::in{'comm'} =~ s<^/bgmreset><>i){
    bgmEdit('','');
    $::in{'name'} = "!SYSTEM";
    $::in{'comm'} = "BGMを削除 by $::in{'player'}";
    $::in{'system'} = 'bgm';
    delete $::in{'color'};
  }
  # BGM変更処理 ----------
  elsif($::in{'comm'} =~ s<^/bgm(\s+.+)><>i){
    my $str = $1;
    my $url;
    if($str =~ s#\s+(https?://\S+)##){ $url = $1 } else { error('URLがありません') }
    my $volume = 100;
    if($str =~ s/\s+vol=([1-9][0-9]{0,2}|0)//){ $volume = $1 }
    my $title = '無題';
    if($str =~ /^\s*(.+?)\s*$/){ $title = $1 }
    #Youtube
    if($url =~ "https?://((www\.)?youtube\.com|youtu\.be)/"){
      if($url =~ /youtube\.com\/watch\?(?:.*?)v=(.+?)(?:&|$)/){
        $url = 'https://youtu.be/'.$1;
      }
      elsif($url =~ /youtu\.be\/(.+)$/){
      }
      else { error('動画IDを取得できませんでした'); }
    }
    #指定URL
    elsif($set::src_url_limit) {
      my $hit = 0;
      foreach my $domain (@set::src_url_list){
        next if !$domain;
        if($url =~ "^https?://$domain"){ $hit = 1; last; }
      }
      if(!$hit){ error('許可されていないURLです'); }
    }
    bgmEdit($url,$title,$volume);
    $::in{'name'} = "!SYSTEM";
    $::in{'comm'} = "BGMを変更 by $::in{'player'}";
    $::in{'info'} = "$title";
    $::in{'system'} = 'bgm:'.$volume.':'.$url;
    delete $::in{'color'};
  }
  # 背景リセット処理 ----------
  elsif($::in{'comm'} =~ s<^/bgreset><>i){
    bgEdit('','');
    $::in{'name'} = "!SYSTEM";
    $::in{'comm'} = "背景を削除 by $::in{'player'}";
    $::in{'system'} = 'bg';
    delete $::in{'color'};
  }
  # 背景変更処理 ----------
  elsif($::in{'comm'} =~ s<^/bg(\s+.+)><>i){
    my $str = $1;
    my $url;
    if($str =~ s#\s+(https?://\S+)##){ $url = $1 } else { error('URLがありません') }
    my $mode = 'resize';
    if($str =~ s/\s+mode=(resize|tiling)//){ $mode = $1 }
    my $title = '無題';
    if($str =~ /^\s*(.+?)\s*$/){ $title = $1 }
    if($set::src_url_limit) {
      my $hit = 0;
      foreach my $domain (@set::src_url_list){
        next if !$domain;
        if($url =~ "^https?://$domain"){ $hit = 1; last; }
      }
      if(!$hit){ error('許可されていないURLです'); }
    }
    bgEdit($mode,$url,$title);
    $::in{'name'} = "!SYSTEM";
    $::in{'comm'} = "背景を変更 by $::in{'player'}";
    $::in{'info'} = "$title";
    $::in{'system'} = 'bg:'.$mode.':'.$url;
    delete $::in{'color'};
  }
  # 発言修正 ----------
  elsif($::in{'comm'} =~ s<^/rewrite:([0-9]+)\s?><>i){
    $::in{'system'} = "rewrite:$1";
  }
  elsif($::in{'comm'} =~ s<^/rewritename:([0-9]+)$><>i){
    $::in{'system'} = "rewritename:$1";
  }
  # チャットパレット更新 ----------
  elsif($::in{'comm'} =~ s<^/paletteupdate\s(.*)$><>is){
    paletteUpdate($::in{'name'}, $1);
    $::in{'system'} = 'palette';
  }
  # 発言者画像の設定 ----------
  elsif($::in{'comm'} =~ s<^/picture-settings-update\s(.*)$><>is){
    pictureSettingsUpdate($::in{'name'}, $1);
    $::in{'system'} = 'picture-settings';
  }
  # タブ追加 ----------
  elsif($::in{'comm'} =~ s<^/tab-add\s+(.+?)(?:\s|$)><>i){
    my $num = tabAdd($1);
    if($num){ $::in{'system'} = "tab:$num=$1"; }
    $::in{'name'} = "!SYSTEM";
    $::in{'comm'} = "タブ「$1」を追加しました。by $::in{'player'}";
    $::in{'tab'} = $num;
  }
  # タブ削除 ----------
  elsif($::in{'comm'} =~ s<^/tab-delete\s+(.+?)(?:\s|$)><>i){
    my $num = tabDelete($1);
    if($num){ $::in{'system'} = "tab:$num="; }
    $::in{'name'} = "!SYSTEM";
    $::in{'comm'} = "タブ「$1」を削除しました。by $::in{'player'}";
    $::in{'tab'} = 1;
  }
  # タブ変更 ----------
  elsif($::in{'comm'} =~ s<^/tab-rename\s+(.+?)-&gt;(.+)(?:\s|$)><>i){
    my $num = tabRename($1,$2);
    if($num){ $::in{'system'} = "tab:$num=$2"; }
    else{ error("タブ「$1」は存在しません。") }
    $::in{'name'} = "!SYSTEM";
    $::in{'comm'} = "タブ「$1」を「$2」に変更しました。by $::in{'player'}";
    $::in{'tab'} = $num;
  }
  # ユニット状態 ----------
  elsif ($::in{'comm'} =~ s<^/state-add\s+(.+?)\s+if\s+(.+?)\s*$><>i) {
    my $stateSettingsText = $1;
    my $conditionText = $2;

    require './lib/pl/unit-state.pl';
    my %result = addUnitState($stateSettingsText, $conditionText);
    my %state = %{ $result{state} };
    my @unitNames = @{ $result{targets}; };
    my $combinedUnitNames = join('，', @unitNames);

    $::in{'name'} = "!SYSTEM";
    $::in{'system'} = "state-add";
    $::in{'info'} = decode('utf8', encode_json \%result);
    $::in{'comm'} = "状態「$state{name}」を追加しました。（対象：$combinedUnitNames）";
  }
  elsif ($::in{'comm'} =~ s<^/state-modify\s+(.+?)\s+if\s+(.+?)\s*$><>i) {
    my $modificationText = $1;
    my $conditionText = $2;

    require './lib/pl/unit-state.pl';
    my %result = modifyUnitState($modificationText, $conditionText);

    $::in{'name'} = "!SYSTEM";
    $::in{'system'} = "state-modify";
    $::in{'info'} = decode('utf8', encode_json \%result);
    $::in{'comm'} = "状態が変更されました";
  }
  elsif ($::in{'comm'} =~ s<^/state-remove\s+if\s+(.+?)\s*$><>i) {
    my $conditionText = $1;

    require './lib/pl/unit-state.pl';
    my %result = removeUnitState($conditionText);

    $::in{'name'} = "!SYSTEM";
    $::in{'system'} = "state-remove";
    $::in{'info'} = decode('utf8', encode_json \%result);
    $::in{'comm'} = "状態が削除されました";
  }
  # レディチェック ----------
  elsif($::in{'comm'} =~ s<^/ready(?:\s(.+)$|$)><>i){
    my $message = defined($1) ? $1 : "レディチェックを開始";
    $::in{'name'} = "!SYSTEM";
    $::in{'comm'} = "$message by $::in{'player'}";
    $::in{'system'} = "ready";
    delete $::in{'color'};
    delete $::in{'address'};
  }
  elsif($::in{'comm'} =~ s<^/ready-(yes|ok|no)(?:\s|$)><>i){
    my $ready = $1 eq 'no' ? 'no' : 'ok';
    $::in{'system'} = "ready-${ready}";
    delete $::in{'comm'};
    delete $::in{'address'};
  }
  # ランダム表の定義 ----------
  elsif($::in{'comm'} =~ s<^/random-table\s+(.+?)\n((?:.+?(?:\n|$))+)><>i){
    my $tableName = $1;
    my $tableRowsSource = $2;
    my @tableRows = &validateRandomTableRows($tableRowsSource);
    my $tableHtml = addRandomTable($tableName, \@tableRows);
    $::in{'name'} = "!SYSTEM";
    $::in{'info'} = $tableHtml;
    $::in{'comm'} = "ランダム表「$tableName」が定義されました";
    $::in{'system'} = "define-random-table";
    delete $::in{'color'};
    delete $::in{'address'};
  }
  # ランダム表の削除 ----------
  elsif($::in{'comm'} =~ s<^/remove-random-table\s+(.+?)\s*$><>i){
    my $tableName = $1;
    removeRandomTable($tableName);
    $::in{'name'} = "!SYSTEM";
    $::in{'comm'} = "ランダム表「$tableName」が削除されました";
    $::in{'system'} = "remove-random-table";
    delete $::in{'color'};
    delete $::in{'address'};
  }
  # ユニット処理 ----------
  #チェック
  elsif($::in{'comm'} =~ s/^[@＠](check|uncheck)(?:\s|$)//i){
    my $check = $1 eq 'check' ? 1 : 0;
    $::in{'info'} = 'チェック：'.($check ? '✔' : '×');
    $::in{'system'} = "check:".$check;
    unitCheck($::in{'name'}, $check);
    delete $::in{'address'};
  }
  #新規
  elsif($::in{'comm'} =~ /^.*? [\@＠] new \s+ .*? $/ixs){
    my @commands = ();
    while ($::in{'comm'} =~ s/^\s* (.*?) [\@＠] new//ixs) {
      my $unitName = $1;
      my $status;
      if ($::in{'comm'} =~ s/^\s* (.*?) ((?:\n[^\n]+?) [\@＠] new)/$2/ixs) {
        $status = $1;
      } else {
        $status = $::in{'comm'};
        $::in{'comm'} = '';
      }
      push(@commands, $unitName . '@new ' . $status);
    }
    my $commandCount = @commands;
    for my $i (0..($commandCount-1)) {
      my $command = $commands[$i];
      $command =~ s/^(.*?) [\@＠] new \s+ ( .*? )$//ixs;
      my $name = $1 || $::in{'name'};
      (my $info, my $system) = unitMake($name, $2);
      if ($i > 0) {
        push(@adds, {name => $name, comm => '', info => $info, 'system' => $system});
      } else {
        $::in{'name'} = $name;
        $::in{'info'} = $info;
        $::in{'system'} = $system;
      }
    }
    delete $::in{'address'};
  }
  #削除
  elsif($::in{'comm'} =~ s/^(.*?)[@＠]delete$//i){
    my $name = $1 ? $1 : $::in{'name'};
    $::in{'name'} = "!SYSTEM";
    $::in{'comm'} = "ユニット「${name}」を削除 by $::in{'player'}";
    $::in{'system'} = "unit-delete:${name}";
    delete $::in{'color'};
    unitDelete($name);
    delete $::in{'address'};
  }
  #追加
  elsif($::in{'comm'} =~ s/^(.*?) [@＠] add \s+ ( .+?  [=＝:：] .*)$//ixs){
    $::in{'name'} = $1 || $::in{'name'};
    $stt_commands = '.+?';
    ($::in{'info'}, $::in{'system'}) = unitCalcEdit($::in{'name'}, $2);
    delete $::in{'address'};
  }
  #更新
  elsif($::in{'comm'} =~ s/^[@＠]statusupdate//s){
    ($::in{'info'}, $::in{'system'}) = unitCalcEdit($::in{'name'}, '');
    delete $::in{'address'};
  }
  elsif ($::in{'game'} eq 'sw2' && $::in{'comm'} =~ s/^[\@＠][+＋](?:睡眠(?:回復)?|rest)[*×x]?(\d+(?:h|時間)?)//i) {
    my $restScale = $1;
    my $roomId = $::in{'room'};
    my $unitName = $::in{'name'};
    require './lib/pl/command/sw2.pl';
    my $command = makeRestCommand($roomId, $unitName, $restScale);

    if (defined($command) && $command ne '') {
      ($::in{'info'}, $::in{'system'}) = unitCalcEdit($unitName, $command);
      delete $::in{'address'};
    }
  }
  elsif ($::in{'game'} eq 'FinalFantasyXIV' && $::in{'comm'} =~ s/^([^\@＠]+?)?[\@＠][-－][DＤｄ][OＯｏ][TＴｔ]//i) {
    my $roomId = $::in{'room'};
    my $unitName = $1 // $::in{'name'};
    require './lib/pl/command/ffxivttrpg.pl';
    my $command = makeDoTCommand($roomId, $unitName);

    if (defined($command) && $command ne '') {
      ($::in{'info'}, $::in{'system'}) = unitCalcEdit($unitName, $command);
      delete $::in{'address'};
    }
    else {
      return;
    }
  }
  elsif ($::in{'game'} eq 'fantastic-freaky-fencers' && $::in{'comm'} =~ s#^[\@＠](闘気|気焔)([=+])([0-9\+\-\*\/()]+)F([0-9\+\-\*\/()]+)D([-+][0-9\+\-\*\/()]+)?(?:\s|$)##i) {
    my $statusName = $1;
    my $operator = $2;
    my $faces = $3;
    my $count = $4;
    my $modification = $5;
    my $unitName = $::in{name};

    require './lib/pl/dice/fantastic-freaky-fencers.pl';
    (my $message, my $value) = fffDiceCheck(undef, $faces, $count, $modification);

    my $command = "${statusName}${operator}${value}";
    ($::in{'info'}, $::in{'system'}) = unitCalcEdit($unitName, $command);
    $::in{'info'} = $message . "\n" . $::in{'info'};
    delete $::in{'address'};
  }
  #変更
  elsif($::in{'comm'} =~ s/^
    [@＠]
    (
      (
        (?:$stt_commands|\*:[HM]P|メモ|memo|url)
        (?:
          (?:[\+＋\-－\*＊\/／=＝] [\+＋\-－\*＊\/／=＝0-9０-９dｄDＤ（）()minmax,]*?)
          |
          (?:[:：] (?:"(?:.*?)"|(?:.*?)))
        )
        (?:\s|$)
      )+
    )//sx){
    my $set_text = $1;
    if ($set_text =~ s#^\*:HP(\S+)##) {
      my $modification = $1;
      foreach my $statusName (@status) {
        next if $statusName !~ /^.+?:HP$/;
        $set_text .= ' ' if $set_text ne '';
        $set_text .= "${statusName}${modification}";
      }
    }
    if ($set_text =~ s#^\*:MP(\S+)##) {
      my $modification = $1;
      foreach my $statusName (@status) {
        next if $statusName !~ /^.+?:MP$/;
        $set_text .= ' ' if $set_text ne '';
        $set_text .= "${statusName}${modification}";
      }
    }
    ($::in{'info'}, $::in{'system'}) = unitCalcEdit($::in{'name'}, $set_text);
    delete $::in{'address'};
  }
  # BCDice処理 ----------
  elsif($::in{'bcdice'}){
    my ($plain, $tips) = dicePlainText($::in{'comm'});
    $plain =~ /^(.*?(?:\s|$))/;
    my $code = $1;
    my $end = diceRawOffset(length($code), $tips);
    my $rawCode = substr($::in{'comm'}, 0, $end);
    $::in{'comm'} = substr($::in{'comm'}, $end);
    $::in{'info'} = diceAnnotateResult($::in{'bcdice'}, $rawCode).'<<'.$code;
    $::in{'system'} = 'dice';
  }
  # ダイス処理 ----------
  elsif(diceCodeCheck()){
    #なんもないよ
  }
  else{
    $::in{'comm'} .= "<picture:$::in{'picture'}>" if $::in{'picture'};
  }
}

error('書き込む情報がありません') if ($::in{'comm'} eq '' && $::in{'info'} eq '' && $::in{'system'} eq '');

# ダイスコード確認 ----------
sub dicePlainText {
  my $text = shift;
  my @tips;
  return ($text, \@tips) if $::in{'game'} ne 'dx3';

  my $plain = '';
  my $last = 0;
  while ($text =~ /&lt;tip&gt;(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)=&gt;.*?&lt;\/tip&gt;/gi) {
    $plain .= substr($text, $last, $-[0] - $last);
    push @tips, [length($plain), length($1), $+[0] - $-[0]];
    $plain .= $1;
    $last = $+[0];
  }
  $plain .= substr($text, $last);
  return ($plain, \@tips);
}

sub diceRawOffset {
  my ($offset, $tips) = @_;
  my $raw = $offset;
  foreach my $tip (@$tips) {
    last if $offset <= $tip->[0];
    $raw += $tip->[2] - $tip->[1];
  }
  return $raw;
}

sub diceComputedTooltip {
  my ($value, $label, $expression, $raw) = @_;
  my @descriptions;
  while ($raw =~ /&lt;tip&gt;-?\d+(?:\.\d+)?(?:e[+-]?\d+)?=&gt;(.*?)&lt;\/tip&gt;/gi) {
    push @descriptions, $1;
  }
  return $value if !@descriptions;
  return "&lt;tip&gt;${value}=&gt;${label}=${expression}; " . join('; ', @descriptions) . '&lt;/tip&gt;';
}

sub diceNormalizeText {
  my $text = shift;
  $text =~ tr/ａ-ｚＡ-Ｚ０-９＋－＊／＾＠＄＃（）＜＞、＝！：｜/a-zA-Z0-9\+\-\*\/\^@\$#\(\)<>,=!:\|/;
  return $text;
}

sub diceDisplayModifier {
  my $display = shift;
  $display =~ s{(&lt;tip&gt;.*?&lt;/tip&gt;)|([ａ-ｚＡ-Ｚ０-９＋－＊／＾＠＄＃（）＜＞、＝！：｜])}
    {defined $1 ? $1 : diceNormalizeText($2)}gei;
  while (1) {
    my ($plain, $tips) = dicePlainText($display);
    last if $plain !~ /\(([0-9+\-*\/]+?)\)/;
    my ($start, $end, $expression) = ($-[0], $+[0], $1);
    my $rawStart = diceRawOffset($start, $tips);
    my $rawEnd = diceRawOffset($end, $tips);
    my $raw = substr($display, $rawStart, $rawEnd - $rawStart);
    my $value = int(calc($expression));
    substr($display, $rawStart, $rawEnd - $rawStart) =
      diceComputedTooltip($value, '修正の式', $expression, $raw);
  }
  return $display;
}

sub diceAnnotateResult {
  my ($result, $rawCode) = @_;
  return $result if $rawCode !~ /&lt;tip&gt;/i || $::in{'game'} ne 'dx3';

  $rawCode =~ s/^\s+|\s+$//g;
  my ($plain, $tips) = dicePlainText($rawCode);
  $plain = diceNormalizeText($plain);

  if ($result =~ /^判定値\d+ C値\d+/ && $plain =~ /^
      ([0-9+\-*\/()]+) (?:r|dx)
      (?:([0-9]+|\([0-9+\-*\/()]+\)))?
      (?:([+\-][0-9+\-*\/()]+))?
      (?:@([0-9+\-*\/()]+)|@\(([0-9+\-*\/()]+)\)|\[([0-9+\-*\/()]+)\])?
      (?:(?:&gt;=|>=)[0-9+\-*()]*)?
      $/ix) {
    my $modifier = $3;
    if (defined $modifier) {
      my $start = diceRawOffset($-[3], $tips);
      my $end = diceRawOffset($+[3], $tips);
      my $rawTail = substr($rawCode, $start, $end - $start);
      if ($rawTail =~ /&lt;tip&gt;/i) {
        my $tail = parenthesisCalc($modifier);
        if ($tail ne '') {
          my $displayTail = diceDisplayModifier($rawTail);
          my ($displayPlain) = dicePlainText($displayTail);
          if ($displayPlain eq $tail) {
            $result =~ s/(\][ \t]*)\Q$tail\E(?=[ \t]*=)/$1$displayTail/;
          }
        }
      }
    }

    return $result;
  }

  my $lastDiceEnd;
  while ($plain =~ /\d+\)?d/gi) {
    my $end = $+[0];
    if (substr($plain, $end, 1) eq '(') {
      my $depth = 0;
      while ($end < length($plain)) {
        my $char = substr($plain, $end++, 1);
        $depth++ if $char eq '(';
        $depth-- if $char eq ')';
        last if $depth == 0;
      }
    } else {
      $end++ while substr($plain, $end, 1) =~ /[0-9]/;
    }
    if (substr($plain, $end, 1) eq '@') {
      $end++;
      $end++ while substr($plain, $end, 1) =~ /[0-9]/;
    }
    $lastDiceEnd = $end;
  }
  if (defined $lastDiceEnd) {
    my $rawOffset = diceRawOffset($lastDiceEnd, $tips);
    my $rawAfterDice = substr($rawCode, $rawOffset);
    return $result if $rawAfterDice !~ /&lt;tip&gt;/i;

    my $afterDice = substr($plain, $lastDiceEnd);
    if ($afterDice =~ /^([+\-][0-9+\-*\/()]+)$/) {
      my $tail = parenthesisCalc($1);
      if ($tail ne '') {
        my $displayTail = diceDisplayModifier($rawAfterDice);
        my ($displayPlain) = dicePlainText($displayTail);
        if ($displayPlain eq $tail) {
          my $count = ($result =~ s/(\][ \t]*)\Q$tail\E(?=[ \t]*=)/$1$displayTail/g);
          return $result if $count;
        }
      }
    }
    $rawCode = substr($plain, 0, $lastDiceEnd) . $rawAfterDice;
  }

  return $result . '<br>式：' . $rawCode;
}

sub diceCodeCheck {
  my ($comm, $tips) = dicePlainText($::in{'comm'});
  # ダイス処理
  if($comm =~ /^(?:
      [\@＠\$＄\#＃]
    | [a-zａ-ｚA-ZＡ-Ｚ0-9０-９\+＋\-－\*＊\/／\^＾\@＠\$＄#＃()（）⌈⌉⌊⌋〔~〕minmaxΣ∑]{2,}
    | 威力[0-9] | [rk][ァ-ヴ] | 成長
  )/ix
    || $comm =~ /^[^\s]*\$(?:貫通|突破)/
  ){
    require './lib/pl/dice.pl';
    my $code;
    ($::in{'info'}, $::in{'system'}, $code) = diceCheck($comm);
    if($::in{'info'}){
      if (defined($code)) {
        my $end = diceRawOffset(length($code), $tips);
        my $rawCode = substr($::in{'comm'}, 0, $end);
        $::in{'comm'} = trimSpaces(substr($::in{'comm'}, $end));
        $::in{'info'} = diceAnnotateResult($::in{'info'}, $rawCode);
        $::in{'info'} .= '<<'.$code;
      } else {
        $comm =~ /^(.*?(?:\s|$))/;
        my $diceCode = $1;
        my $end = diceRawOffset(length($diceCode), $tips);
        my $rawCode = substr($::in{'comm'}, 0, $end);
        $::in{'comm'} = substr($::in{'comm'}, $end);
        $::in{'comm'} = '' if $::in{'system'} eq 'dice:calc' && $::in{'comm'} =~ /^[=＝]$/;
        $::in{'info'} = diceAnnotateResult($::in{'info'}, $rawCode);
        $::in{'info'} .= '<<'.$diceCode;
      }
      return $::in{'info'};
    }
  }
  # ダイス末尾マッチ
  if($comm =~ /\s((?:
      [\@＠\$＄\#＃]
    | [a-zａ-ｚA-ZＡ-Ｚ0-9０-９\+＋\-－\*＊\/／\^＾\@＠\$＄#＃()（）⌈⌉⌊⌋〔~〕minmaxΣ∑]{2,}
    | 威力 | [rk][ァ-ヴ] | 成長
    | ([a-zａ-ｚA-ZＡ-Ｚ0-9０-９\+＋\-－\*＊\/／()（）]*dc[a-zａ-ｚA-ZＡ-Ｚ0-9０-９\+＋\-－\*＊\/／()（）]*(\s*(add|sub)\s*[a-zａ-ｚA-ZＡ-Ｚ0-9０-９\+＋\-－\*＊\/／()（）]+)?)
  )(?!.*\s).*)$/ix){
    require './lib/pl/dice.pl';
    my $code;
    ($::in{'info'}, $::in{'system'}, $code) = diceCheck($1);
    if($::in{'info'}){
      if (defined($code)) {
        my $offset = length($comm) - length($code);
        my $start = diceRawOffset($offset, $tips);
        my $rawCode = substr($::in{'comm'}, $start);
        $::in{'comm'} = trimSpaces(substr($::in{'comm'}, 0, $start));
        $::in{'info'} = diceAnnotateResult($::in{'info'}, $rawCode);
        $::in{'info'} .= '<<'.$code;
      } else {
        $comm =~ /\s((?!.*\s).*)$/;
        my $diceCode = $1;
        my $start = diceRawOffset($-[0], $tips);
        my $rawCode = substr($::in{'comm'}, $start);
        $::in{'comm'} = substr($::in{'comm'}, 0, $start);
        $::in{'comm'} = '' if $::in{'system'} eq 'dice:calc' && $::in{'comm'} =~ /^[=＝]$/;
        $::in{'info'} = diceAnnotateResult($::in{'info'}, $rawCode);
        $::in{'info'} .= '<<'.$diceCode;
      }
      return $::in{'info'};
    }
  }
}

sub trimSpaces {
  my $text = shift;
  $text =~ s/\A\s*//;
  $text =~ s/\s*\Z//;
  return $text;
}

if (
  $::in{'game'} eq 'dx3'
  && (!defined $::in{'system'} || $::in{'system'} eq '')
  && (!defined $::in{'address'} || $::in{'address'} eq '')
  && is_dx3_scene_switch_text($::in{'comm'})
) {
  my @changed = dx3_reset_round_checks_by_scope('scene');
  if (@changed) {
    push(@adds, {'name' => '!SYSTEM', 'comm' => '', 'info' => '', 'system' => 'dx3-scene-reset'});
  }
}

# 秘話 ----------
if($::in{'address'}){
  $::in{'name'} .= ' > '.$::in{'addressName'};
  $::in{'address'} .= $::in{'openlater'} ? '#' : '';
}

# 最終安全装置 ----------
$::in{$_} = finalSafetyMain($::in{$_}) foreach ('comm','info');
$::in{$_} = finalSafetySub($::in{$_})  foreach ('tab','name','color','system','player','userId','address');
sub finalSafetyMain {
  my $text = shift;
  $text =~ s/<>/&lt;&gt;/g; $text =~ s/\r\n?|\n/<br>/g;
  return $text;
}
sub finalSafetySub {
  my $text = shift;
  $text =~ s/<>/&lt;&gt;/g; $text =~ s/\r\n?|\n/ /g;
  return $text;
}

# 時間取得 ----------
my @time = localtime(time);
my $date = sprintf("%04d/%02d/%02d %02d:%02d:%02d", $time[5]+1900,$time[4]+1,$time[3],$time[2],$time[1],$time[0]);


# カウンター ----------
sysopen(my $NUM, $dir."log-num-$::in{'logKey'}.dat", O_RDWR) or error "log-num-$::in{'logKey'}.datが開けません";
flock($NUM, 2);
my $counter = <$NUM>;
seek($NUM, 0, 0);

$counter++;

# 新規データ ----------
my @posts;
push(@posts, "$counter<>$date<>$::in{'tab'}<>$::in{'name'}<>$::in{'color'}<>$::in{'comm'}<>$::in{'info'}<>$::in{'system'}<>$::in{'player'}<$::in{'userId'}><>$::in{'address'}<>\n");
# 追加データ ----------
foreach my $add (@adds){
  $counter++;
  my $name = $add->{name} || $::in{'name'};
  push(@posts, "$counter<>$date<>$::in{'tab'}<>$name<>$::in{'color'}<>$add->{'comm'}<>$add->{'info'}<>$add->{'system'}<>$::in{'player'}<$::in{'userId'}><>$::in{'address'}<>\n");
}

# 過去ログに追加 ----------
sysopen(my $LOG, $dir.'log-all.dat', O_WRONLY | O_APPEND) or error "log-all.datが開けません";
print $LOG join("", @posts);
close($LOG);

@posts = reverse @posts;

# 現在ログに追加 ----------
sysopen(my $FH, $dir.'log-pre.dat', O_RDWR) or error "log-pre.datが開けません";
flock($FH, 2);
my @lines = <$FH>;
seek($FH, 0, 0);
unshift (@lines, @posts);
for (0 .. $log_pre_max-1) {
  print $FH $lines[$_];
}
truncate($FH, tell($FH));
close($FH);

print $NUM $counter;
truncate($NUM, tell($NUM));
close($NUM);

print "Content-type:application/json; charset=UTF-8\n\n";
  print '{"status":"ok","text":"書き込み完了"}';

exit;


###################
### サブルーチン

# 参加者 ----------
sub memberEdit {
  my $type = shift;
  my $name = shift;
  my $user = shift;
  
  my %data;
  sysopen(my $FH, $dir.'room.dat', O_RDWR) or error "room.datが開けません";
  flock($FH, 2);
  my %data = %{ decode_json(encode('utf8', (join '', <$FH>))) };
  seek($FH, 0, 0);
  
  if   ($type eq 'enter' && $user){
    $data{'member'}{$user} = {};
    $data{'member'}{$user}{'name'} = $name;
    $data{'member'}{$user}{'date'} = time;
  }
  elsif($type eq 'exit') {
    delete $data{'member'}{$user};
  }
  # 最終アクセスが1日前のは消す
  foreach my $key (keys %{$data{'member'}}) {
    if(ref($data{'member'}{$key}) eq 'HASH' && time - $data{'member'}{$key}{'date'} < 60*60*24){ next; }
    delete $data{'member'}{$key};
  }
  
  print $FH decode('utf8', encode_json \%data);
  truncate($FH, tell($FH));
  close($FH);
  
  if($::in{'system'} eq 'reload'){
    print "Content-type:application/json; charset=UTF-8\n\n";
    print decode('utf8', encode_json \%{$data{'member'}});
    exit;
  }
}

# トピック ----------
sub topicEdit {
  my $topic = shift;
  $topic =~ s/\r\n?|\n/<br>/g;
  
  my %data;
  sysopen(my $FH, $dir.'room.dat', O_RDWR) or error "room.datが開けません";
  flock($FH, 2);
  my %data = %{ decode_json(encode('utf8', (join '', <$FH>))) };
  seek($FH, 0, 0);
  
  $data{'topic'} = $topic;
  
  print $FH decode('utf8', encode_json \%data);
  truncate($FH, tell($FH));
  close($FH);
}
# マップ ----------
sub mapEdit {
  my $mapSourceText = shift;

  sysopen(my $FH, $dir.'room.dat', O_RDWR) or error "room.datが開けません";
  flock($FH, 2);
  my %data = %{ decode_json(encode('utf8', (join '', <$FH>))) };
  seek($FH, 0, 0);

  $data{'map'} = $mapSourceText;

  print $FH decode('utf8', encode_json \%data);
  truncate($FH, tell($FH));
  close($FH);
}
# メモ ----------
sub memoEdit {
  my $num  = shift;
  my $memo = shift;
  $memo =~ s/<br>/\n/g;

  if($num eq '0'){ error('0番のメモは指定できません。') }
  
  my %data;
  sysopen(my $FH, $dir.'room.dat', O_RDWR) or error "room.datが開けません";
  flock($FH, 2);
  my %data = %{ decode_json(encode('utf8', (join '', <$FH>))) };
  seek($FH, 0, 0);
  
  if($num eq ''){ push(@{$data{'memo'}}, $memo); $num = $#{$data{'memo'}}; }
  else{ $num--; $data{'memo'}[$num] = $memo; }
  
  print $FH decode('utf8', encode_json \%data);
  truncate($FH, tell($FH));
  close($FH);
  
  return $num;
}
# 背景 ----------
sub bgEdit {
  my $mode = shift;
  my $url = shift;
  my $title = shift;
  
  my %data;
  sysopen(my $FH, $dir.'room.dat', O_RDWR) or error "room.datが開けません";
  flock($FH, 2);
  my %data = %{ decode_json(encode('utf8', (join '', <$FH>))) };
  seek($FH, 0, 0);
  
  $data{'bg'}{'mode'} = $mode;
  $data{'bg'}{'url'} = $url;
  $data{'bg'}{'title'} = $title;
  
  if($url){
    $data{'bg-history'}{$url} = $title;
  }
  
  print $FH decode('utf8', encode_json \%data);
  truncate($FH, tell($FH));
  close($FH);
}
# BGM ----------
sub bgmEdit {
  my $url = shift;
  my $title = shift;
  my $volume = shift;
  
  my %data;
  sysopen(my $FH, $dir.'room.dat', O_RDWR) or error "room.datが開けません";
  flock($FH, 2);
  my %data = %{ decode_json(encode('utf8', (join '', <$FH>))) };
  seek($FH, 0, 0);
  
  if($url){
    $data{'bgm'}{'url'} = $url;
    $data{'bgm'}{'title'} = $title;
    $data{'bgm'}{'vol'} = $volume;
    
    $data{'bgm-history'}{$url} = [ $title,$volume ];
  }
  else {
    delete $data{'bgm'};
  }
  
  print $FH decode('utf8', encode_json \%data);
  truncate($FH, tell($FH));
  close($FH);
}

# タブ追加 ----------
sub tabAdd {
  my $name = shift;
  if(!$name){ error('タブの名前が入力されていません'); }
  
  sysopen(my $FH, $dir.'room.dat', O_RDWR) or error "room.datが開けません";
  flock($FH, 2);
  my %data = %{ decode_json(encode('utf8', (join '', <$FH>))) };
  seek($FH, 0, 0);

  my $num = 0;
  foreach (keys %{$data{'tab'}}){
    if($_ > $num){ $num = $_ }
  }
  $num++;
  if(keys %{$data{'tab'}} < 10){ $data{'tab'}{$num} = $name; }
  else { error('これ以上タブを追加できません'); }
  
  print $FH decode('utf8', encode_json \%data);
  
  truncate($FH, tell($FH));
  close($FH);

  return $num;
}

# タブ削除 ----------
sub tabDelete {
  my $name = shift;
  if(!$name){ error('タブの名前が入力されていません'); }
  
  sysopen(my $FH, $dir.'room.dat', O_RDWR) or error "room.datが開けません";
  flock($FH, 2);
  my %data = %{ decode_json(encode('utf8', (join '', <$FH>))) };
  seek($FH, 0, 0);

  my $num;
  foreach (keys %{$data{'tab'}}){
    if($data{'tab'}{$_} eq $name){ delete $data{'tab'}{$_}; $num = $_; last; }
  }
  
  print $FH decode('utf8', encode_json \%data);
  
  truncate($FH, tell($FH));
  close($FH);

  return $num;
}

# タブリネーム ----------
sub tabRename {
  my $before = shift;
  my $after  = shift;
  if(!$before){ error('タブの名前が入力されていません'); }
  if(!$after ){ error('変更後の名前が入力されていません'); }
  
  sysopen(my $FH, $dir.'room.dat', O_RDWR) or error "room.datが開けません";
  flock($FH, 2);
  my %data = %{ decode_json(encode('utf8', (join '', <$FH>))) };
  seek($FH, 0, 0);

  my $num;
  foreach (keys %{$data{'tab'}}){
    if($data{'tab'}{$_} eq $before){ $data{'tab'}{$_} = $after; $num = $_; last; }
  }
  
  print $FH decode('utf8', encode_json \%data);
  
  truncate($FH, tell($FH));
  close($FH);

  return $num;
}

# 行動済みチェックリセット ----------
sub checkReset {
  sysopen(my $FH, $dir.'room.dat', O_RDWR) or error "room.datが開けません";
  flock($FH, 2);
  my %data = %{ decode_json(encode('utf8', (join '', <$FH>))) };
  seek($FH, 0, 0);
  
  foreach my $name (keys %{$data{'unit'}}) {
    delete $data{'unit'}{$name}{'check'};
    if ($::in{'game'} eq 'dx3') {
      my $round_checks = normalize_dx3_round_checks($data{'unit'}{$name}{'roundChecks'});
      foreach my $item (@{$round_checks}) {
        my $scope = normalize_dx3_round_check_scope($item->{'scope'});
        next if $scope ne 'round';
        $item->{'used'} = 0;
        $item->{'checked'} = 0;
      }
      $data{'unit'}{$name}{'roundChecks'} = $round_checks;
    }
  }
  
  print $FH decode('utf8', encode_json \%data);
  truncate($FH, tell($FH));
  close($FH);
}

sub is_dx3_scene_switch_text {
  my $text = shift;
  $text = '' if !defined $text;
  $text =~ s/<br\s*\/?>/\n/gi;
  return $text =~ /(?:^|\n)\s*##\s*Scene\s*[:：]/i;
}

sub dx3_reset_round_checks_by_scope {
  my $scope = shift;
  my $target_scope = normalize_dx3_round_check_scope($scope);

  sysopen(my $FH, $dir.'room.dat', O_RDWR) or error "room.datが開けません";
  flock($FH, 2);
  my %data = %{ decode_json(encode('utf8', (join '', <$FH>))) };
  seek($FH, 0, 0);

  my @changed_names = ();
  foreach my $name (keys %{$data{'unit'}}) {
    my $round_checks = normalize_dx3_round_checks($data{'unit'}{$name}{'roundChecks'});
    my $changed = 0;
    foreach my $item (@{$round_checks}) {
      my $item_scope = normalize_dx3_round_check_scope($item->{'scope'});
      next if $item_scope ne $target_scope;
      my $used_raw = $item->{'used'};
      my $used =
          (defined $used_raw && "$used_raw" =~ /\A\d+\z/)
            ? int($used_raw)
            : ($item->{'checked'} ? 1 : 0);
      next if $used == 0 && !$item->{'checked'};
      $item->{'used'} = 0;
      $item->{'checked'} = 0;
      $changed = 1;
    }
    if ($changed) {
      $data{'unit'}{$name}{'roundChecks'} = $round_checks;
      push(@changed_names, $name);
    }
  }

  print $FH decode('utf8', encode_json \%data);
  truncate($FH, tell($FH));
  close($FH);

  return @changed_names;
}
# ラウンド変更 ----------
sub roundChange {
  my $num = shift;
  sysopen(my $FH, $dir.'room.dat', O_RDWR) or error "room.datが開けません";
  flock($FH, 2);
  my %data = %{ decode_json(encode('utf8', (join '', <$FH>))) };
  seek($FH, 0, 0);
  
  if($num eq 'reset'){
    $data{'round'} = 0;
  }
  elsif($num =~ /\A=(\d+)/){
    $data{'round'} = $1;
  }
  else { $data{'round'} += $num; }
  
  print $FH decode('utf8', encode_json \%data);
  truncate($FH, tell($FH));
  close($FH);
  
  checkReset;
  return $data{'round'};
}

# 独自ランダム表 ----------
sub validateRandomTableRows {
  my $source = shift;
  my @split = split("\n", $source);
  my @validated = ();
  foreach my $row (@split) {
    if ($row =~ /^\s*$/) {
      next;
    }
    push(@validated, $row);
  }
  return @validated;
}
sub addRandomTable {
  my $tableName = shift;
  my $rowsReference = shift;
  my @rows = @{ $rowsReference };
  my $diceCodeRow = @rows[0] =~ /^\d+D\d+$/i ? @rows[0] : undef;

  my %table = ();

  if (defined($diceCodeRow)) {
    my $totalRowCount = @rows;
    my @rowSources = @rows[1...$totalRowCount];

    @rows = ();
    foreach my $row (@rowSources) {
      next if $row eq '';
      if ($row =~ s/^(\d+(?:-(?:\d+)?)?|-\d+)\s+//) {
        my $range = $1;
        (my $begin, my $end) = split('-', $range);
        $begin = $end if $begin eq '';
        $end = $begin if $end eq '';

        foreach my $i ($begin .. $end) {
          push(@rows, "$i:$row");
        }
      }
    }

    my %diceCode = ();
    $diceCode{'command'} = $diceCodeRow;
    $table{'diceCode'} = \%diceCode;
  }

  $table{'rows'} = \@rows;

  sysopen(my $FH, $dir.'room.dat', O_RDWR) or error "room.datが開けません";
  flock($FH, 2);
  my %data = %{ decode_json(encode('utf8', (join '', <$FH>))) };
  seek($FH, 0, 0);

  if (!defined($data{randomTables})) {
    $data{randomTables} = ();
  }
  $data{randomTables}{$tableName} = \%table;

  print $FH decode('utf8', encode_json \%data);
  truncate($FH, tell($FH));
  close($FH);

  return makeRandomTableHtml reformatRandomTable \%table;
}
sub removeRandomTable {
  my $tableName = shift;

  sysopen(my $FH, $dir.'room.dat', O_RDWR) or error "room.datが開けません";
  flock($FH, 2);
  my %data = %{ decode_json(encode('utf8', (join '', <$FH>))) };
  seek($FH, 0, 0);

  if (defined($data{randomTables})) {
    my %randomTables = %{ $data{randomTables} };
    delete $randomTables{$tableName};
    $data{randomTables} = \%randomTables;
  }

  print $FH decode('utf8', encode_json \%data);
  truncate($FH, tell($FH));
  close($FH);
}

# ユニット作成 ----------
sub unitMake {
  my $set_name = shift;
  my $set_data = shift;
  
  if($set_name eq ''){ error 'ユニットの名前が指定されていません。' }
  
  my %new;
  my $result;
  my $memo_visibility = $memoVisibilityProvided
                      ? $memoVisibilityInput
                      : ($::in{'unitMonster'} ? 'secret' : 'public');
  if (defined $::in{'unitSwordCount'}) {
    my $count = int($::in{'unitSwordCount'});
    $count = 0 if $count < 0;
    $::in{'unitSwordCount'} = $count;
  }
  my $is_monster = $::in{'unitMonster'} ? 1 : 0;
  if($set_data =~ /^http/){
    require './lib/pl/convert.pl';
    (my $new_data, $result) = dataConvert($set_data);
    %new = %{$new_data}
  }
  else {
    while ($set_data =~ s/(.+?) [:：] (?: "(.*?)" | (.*?) ) (?:\s|$)//xs){
      my $label  = $1;
      my $value = $2 || $3;
      if($label =~ /^(?:メモ|memo)$/){
        $new{'memo'} = $value;
      }
      elsif($label =~ /^(?:url)$/){
        $new{'url'} = $value;
      }
      else {
        $new{'status'}{$label} = $value;
        if (!$is_monster) {
          $result .= ($result ? '　' : '') . "<b>$label</b>:@{[ commify($value) ]}";
        }
        push(@{$new{'sttnames'}}, $label);
      }
    }
    if($new{'url'}) {
      $result  = "<b>参照先</b>:$new{'url'}" . ($result ? "<br>$result" : '');
    }
    if($new{'memo'}){ $result .= ($result ? '　' : '') . "<b>メモ</b>:$new{'memo'}"; }
  }
  $result = '' if $is_monster;
  if ($::in{'game'} eq 'dx3') {
    $new{'roundChecks'} = defined $dx3RoundChecksInput
      ? $dx3RoundChecksInput
      : normalize_dx3_round_checks($new{'roundChecks'});
    $new{'roundChecksVisibility'} = defined $dx3RoundChecksVisibilityInput
      ? $dx3RoundChecksVisibilityInput
      : normalize_dx3_round_checks_visibility($new{'roundChecksVisibility'});
    $new{'roundChecksLimitVisibility'} = defined $dx3RoundChecksLimitVisibilityInput
      ? $dx3RoundChecksLimitVisibilityInput
      : normalize_dx3_round_checks_limit_visibility($new{'roundChecksLimitVisibility'});
    $new{'modifiers'} = defined $dx3ModifiersInput
      ? $dx3ModifiersInput
      : normalize_dx3_modifiers($new{'modifiers'});
  }
  if (ref $new{'status'} eq 'HASH') {
    foreach my $label (keys %{$new{'status'}}) {
      delete $new{'status'}{$label} if is_reserved_unit_status_name($label);
    }
  }
  if (ref $new{'sttnames'} eq 'ARRAY') {
    my @filtered = grep { !is_reserved_unit_status_name($_) } @{$new{'sttnames'}};
    $new{'sttnames'} = \@filtered;
  }
  my $result_system;
  $result_system .= ($result_system ? ' | ' : '') . "$_>$new{'status'}{$_}" foreach (@{$new{'sttnames'}});
  $new{'ownerUserId'} = $::in{'userId'};
  $result_system .= ($result_system ? ' | ' : '') . "ownerUserId>$new{'ownerUserId'}";
  my %new_secret = ();
  foreach my $label (@{$new{'sttnames'}}) {
    my $raw_visibility = exists $statusSecretInput{$label}
                       ? $statusSecretInput{$label}
                       : ($is_monster ? 'unknown' : undef);
    my $visibility = normalize_status_visibility($raw_visibility);
    if ($visibility ne 'public') {
      $new_secret{$label} = $visibility;
    }
  }
  $new{'statusSecret'} = \%new_secret;
  my $secret_list = join(',', sort grep { $new_secret{$_} eq 'secret' } keys %new_secret);
  my $unknown_list = join(',', sort grep { $new_secret{$_} eq 'unknown' } keys %new_secret);
  if ($statusSecretProvided || $secret_list ne '') {
    $result_system .= ($result_system ? ' | ' : '') . "secret>$secret_list";
  }
  if ($statusSecretProvided || $unknown_list ne '') {
    $result_system .= ($result_system ? ' | ' : '') . "unknown>$unknown_list";
  }
  if($new{'url'}) { $result_system .= " | url>$new{'url'}"; }
  if($new{'memo'}){ $result_system .= " | memo>$new{'memo'}"; }
  $result_system .= ($result_system ? ' | ' : '') . "memoVisibility>$memo_visibility";
  if ($::in{'game'} eq 'dx3') {
    $result_system .= ($result_system ? ' | ' : '') . "roundChecksB64>" . encode_dx3_json_base64($new{'roundChecks'});
    $result_system .= ($result_system ? ' | ' : '') . "roundChecksVisibility>$new{'roundChecksVisibility'}";
    $result_system .= ($result_system ? ' | ' : '') . "roundChecksLimitVisibility>$new{'roundChecksLimitVisibility'}";
    $result_system .= ($result_system ? ' | ' : '') . "modifiersB64>" . encode_dx3_json_base64($new{'modifiers'});
  }
  if($new{'palette'}){ push(@adds, {'system'=>'palette'}); }
  $result_system = 'unit:('.$result_system.')';
  
  $new{'color'} = $::in{'color'};
  $new{'memoVisibility'} = $memo_visibility;
  
  sysopen(my $FH, $dir.'room.dat', O_RDWR) or error "room.datが開けません";
    flock($FH, 2);
    my %data = %{ decode_json(encode('utf8', (join '', <$FH>))) };
    seek($FH, 0, 0);
    
    $data{'unit'}{$set_name} = \%new;
    
    print $FH decode('utf8', encode_json \%data);
    truncate($FH, tell($FH));
  close($FH);
  
  return ($result, $result_system);
}
# ユニット削除 ----------
sub unitDelete {
  my $set_name = shift;
  
  sysopen(my $FH, $dir.'room.dat', O_RDWR) or error "room.datが開けません";
  flock($FH, 2);
  my %data = %{ decode_json(encode('utf8', (join '', <$FH>))) };
  seek($FH, 0, 0);
  
  delete $data{'unit'}{$set_name};
  
  print $FH decode('utf8', encode_json \%data);
  truncate($FH, tell($FH));
  close($FH);
}
# ユニットチェック変更 ----------
sub unitCheck {
  my $set_name = shift;
  my $set_check = shift;
  
  sysopen(my $FH, $dir.'room.dat', O_RDWR) or error "room.datが開けません";
  flock($FH, 2);
  my %data = %{ decode_json(encode('utf8', (join '', <$FH>))) };
  seek($FH, 0, 0);
  
  my $updateflag;
  if (exists $data{'unit'}{$set_name}) {
    $data{'unit'}{$set_name}{'check'} = $set_check;
    $updateflag = 1;
  }
  $data{'unit'}{$set_name}{'color'} = $::in{'color'} if $updateflag || $::in{'unitAdd'};
  
  print $FH decode('utf8', encode_json \%data);
  truncate($FH, tell($FH));
  close($FH);
}
# ユニットステータス計算・変更 ----------
sub unitCalcEdit {
  my $set_name = shift;
  my $set_text = shift;
  my $update = $set_text ? 0 : 1;
  
  if($set_name eq ''){ error 'ユニットの名前が指定されていません。' }
  
  sysopen(my $FH, $dir.'room.dat', O_RDWR) or error "room.datが開けません";
  flock($FH, 2);
  my %data = %{ decode_json(encode('utf8', (join '', <$FH>))) };
  seek($FH, 0, 0);
  
  my $result_info; my $result_system; my $memo_flag; my $url_flag;
  my $existing_secret_ref =
      ref $data{'unit'}{$set_name}{'statusSecret'} eq 'HASH'
        ? $data{'unit'}{$set_name}{'statusSecret'}
        : {};
  my $existing_memo_visibility = normalize_status_visibility($data{'unit'}{$set_name}{'memoVisibility'});
  my $memo_visibility = $existing_memo_visibility;
  my $memo_visibility_changed = 0;
  if ($memoVisibilityProvided) {
    $memo_visibility = $memoVisibilityInput // 'public';
    $memo_visibility_changed = ($memo_visibility ne $existing_memo_visibility);
  }
  $data{'unit'}{$set_name}{'memoVisibility'} = $memo_visibility;
  if ($::in{'game'} eq 'dx3') {
    $data{'unit'}{$set_name}{'roundChecks'} = normalize_dx3_round_checks($data{'unit'}{$set_name}{'roundChecks'});
    $data{'unit'}{$set_name}{'roundChecksVisibility'} = normalize_dx3_round_checks_visibility($data{'unit'}{$set_name}{'roundChecksVisibility'});
    $data{'unit'}{$set_name}{'roundChecksLimitVisibility'} = normalize_dx3_round_checks_limit_visibility($data{'unit'}{$set_name}{'roundChecksLimitVisibility'});
    $data{'unit'}{$set_name}{'modifiers'} = normalize_dx3_modifiers($data{'unit'}{$set_name}{'modifiers'});
    if (defined $dx3RoundChecksInput) {
      $data{'unit'}{$set_name}{'roundChecks'} = $dx3RoundChecksInput;
    }
    if (defined $dx3RoundChecksVisibilityInput) {
      $data{'unit'}{$set_name}{'roundChecksVisibility'} = $dx3RoundChecksVisibilityInput;
    }
    if (defined $dx3RoundChecksLimitVisibilityInput) {
      $data{'unit'}{$set_name}{'roundChecksLimitVisibility'} = $dx3RoundChecksLimitVisibilityInput;
    }
    if (defined $dx3ModifiersInput) {
      $data{'unit'}{$set_name}{'modifiers'} = $dx3ModifiersInput;
    }
  }
  my $format_secret_change = sub {
    my ($diff_text, $before_value, $after_value) = @_;
    my $text = $diff_text // '';

    if ($text eq '' && defined $before_value && defined $after_value && $before_value ne '' && $after_value ne '') {
      if ($before_value =~ /^-?\d+(?:\/-?\d+)?$/ && $after_value =~ /^-?\d+(?:\/-?\d+)?$/) {
        my ($before_now) = split('/', $before_value, 2);
        my ($after_now)  = split('/', $after_value, 2);
        if (defined $before_now && defined $after_now && $before_now =~ /^-?\d+$/ && $after_now =~ /^-?\d+$/) {
          my $delta = $after_now - $before_now;
          if    ($delta > 0) { $text = '+' . $delta; }
          elsif ($delta < 0) { $text = $delta; }
          else               { $text = '±0'; }
        }
      }
    }

    if ($text eq '') {
      $text = '更新';
    }

    return " [$text]";
  };
  $set_text =~ tr/０-９＋－÷＊＝：！（）/0-9\+\-\/\*=:!()/;
  my $has_status_update = 0;
  while($set_text =~ s/^($stt_commands|メモ|memo|url)([+\-\*\/=\:])(?:"(.*?)"|(.*?))(?:\s|$)//s){
    my ($type, $op, $text, $num) = ($1,$2,$3,$4);
    # メモ
    if($type =~ /^(メモ|memo)$/){
      my $before_memo = $data{'unit'}{$set_name}{'memo'};
      if($text eq '' && $num){ $text = $num; }
      if($op ne ":"){ $text = $op . $text; }
      #my $result = tagConvert($text);
      my $result = $text;
      $result =~ s/\n/<br>/g;
      $data{'unit'}{$set_name}{'memo'} = $result;
      $memo_flag = 1;
      my $memo_visibility_now = $memo_visibility;
      if ($memo_visibility_now eq 'secret') {
        # 秘匿時はメインチャットへ出力しない
      }
      elsif ($memo_visibility_now eq 'unknown') {
        my $change_note = $format_secret_change->('', $before_memo, $result);
        $result_info .= ($result_info ? '　' : '') . "<b>メモ</b>$change_note";
      }
      else {
        $result_info .= ($result_info ? '　' : '') . "<b>メモ</b>:" . $result;
      }
    }
    # URL
    elsif($type =~ /^(url)$/i){
      if($text eq '' && $num){ $text = $num; }
      if($op ne ":"){ $text = $op . $text; }
      my $result = $text;
      $result =~ s/\n//g;
      $data{'unit'}{$set_name}{'url'} = $result;
      $result_info .= "<b>参照先</b>:<a href=\"$result\" target=\"_blank\">$result</a><br>".$result_info;
      $url_flag = 1;
    }
    # 通常
    else {
      if($num eq '' && $text){ $num = $text; }
      my $rolledText;
      my $before_value = $data{'unit'}{$set_name}{'status'}{$type};
      my $raw_visibility =
          $statusSecretProvided
            ? $statusSecretInput{$type}
            : (ref $existing_secret_ref eq 'HASH' ? $existing_secret_ref->{$type} : undef);
      my $visibility = normalize_status_visibility($raw_visibility);
      my $is_secret = $visibility eq 'secret';
      my $is_unknown = $visibility eq 'unknown';
      if($op =~ /^[+\-\*\/=]$/ && $num =~ /^[+\-\*\/0-9\.d()minmax,]+$/i){
        if ($num =~ /^(min|max)\((.+?),(.+)\)$/) {
          my $functionName = $1;
          my $arg1 = $2;
          my $arg2 = $3;

          my $num1 = parenthesisCalc($arg1);
          ($num1, my $rolledText1) = diceInStatusCommand($num1);

          my $num2 = parenthesisCalc($arg2);
          ($num2, my $rolledText2) = diceInStatusCommand($num2);

          if ($rolledText1 ne '') {
            if ($rolledText2 ne '') {
              $rolledText = $rolledText1 . ', ' . $rolledText2;
            }
            else {
              $rolledText = $rolledText1;
            }
          }
          elsif ($rolledText2 ne '') {
            $rolledText = $rolledText2;
          }
          else {
            $rolledText = '';
          }

          if ($functionName =~ /^min$/i) {
            $num = _min(calc($num1), calc($num2));
          }
          elsif ($functionName =~ /^max$/i) {
            $num = _max(calc($num1), calc($num2));
          }
          else {
            return;
          }
        }
        else {
          $num = parenthesisCalc($num);
          ($num, $rolledText) = diceInStatusCommand($num);
        }
        my ($result, $diff, $over) = sttCalc($type,$num,$op,$data{'unit'}{$set_name}{'status'}{$type});
        $data{'unit'}{$set_name}{'status'}{$type} = $result;
        $diff .= "(over${over})" if $over;
        $result =~ s{^-\d+}{<span class="minus">$&</span>};
        $result =~ s{^(0)(/.+?)?$}{<span class="hp zero">$1</span>$2} if $type =~ /^(?:.+?:)?HP$/;

        my $line = '';
        if (!$is_secret) {
          my $prefix = $rolledText ? $rolledText . "　" : '';
          if ($is_unknown) {
            my $change_note = $format_secret_change->($diff, $before_value, $result);
            $line = $prefix . "<b>$type</b>$change_note";
          }
          else {
            $line = $prefix . "<b>$type</b>:@{[ commify($result) ]}";
            $line .= " [$diff]" if ($diff ne '');
          }
        }
        if ($line ne '') {
          $result_info .= '<br>' if $result_info;
          $result_info .= $line;
        }
      }
      elsif($op =~ /^:$/){
        my $result = $num;
        $data{'unit'}{$set_name}{'status'}{$type} = $result;
        $result =~ s{^-\d+}{<span class="minus">$&</span>};
        $result =~ s{^(0)(/.+?)?$}{<span class="hp zero">$1</span>$2} if $type =~ /^(?:.+?:)?HP$/;
        my $line = '';
        if (!$is_secret) {
          if ($is_unknown) {
            my $change_note = $format_secret_change->('', $before_value, $result);
            $line = "<b>$type</b>$change_note";
          }
          else {
            $line = "<b>$type</b>:@{[ commify($result) ]}";
          }
        }
        if ($line ne '') {
          $result_info .= ($result_info ? '　' : '') . $line;
        }
      }
      push(@status, $type);
      $has_status_update = 1;
    }
  }
  if($result_info || $update || $has_status_update || $memo_visibility_changed || $memo_flag || $url_flag){
    my %new;
    my %status_secret = ();
    my $existing_secret = $data{'unit'}{$set_name}{'statusSecret'};
    @status = do { my %c; grep {!$c{$_}++} @status }; # 重複削除
    @status = grep { !is_reserved_unit_status_name($_) } @status;
    foreach my $type (@status){
      $new{$type} = $data{'unit'}{$set_name}{'status'}{$type};
      $result_system .= ($result_system ? ' | ' : '')."$type>$new{$type}";
      if($statusSecretProvided){
        my $visibility = normalize_status_visibility($statusSecretInput{$type});
        if ($visibility ne 'public') {
          $status_secret{$type} = $visibility;
        }
      }
      elsif(!$statusSecretProvided && ref $existing_secret eq 'HASH' && $existing_secret->{$type}){
        my $visibility = normalize_status_visibility($existing_secret->{$type});
        if ($visibility ne 'public') {
          $status_secret{$type} = $visibility;
        }
      }
    }
    $data{'unit'}{$set_name}{'statusSecret'} = \%status_secret;
    if ($statusSecretProvided) {
      my @secret_names = sort grep { $status_secret{$_} eq 'secret' } keys %status_secret;
      my @unknown_names = sort grep { $status_secret{$_} eq 'unknown' } keys %status_secret;
      if (@secret_names) {
        $result_system .= ($result_system ? ' | ' : '') . "secret>" . join(',', @secret_names);
      }
      if (@unknown_names) {
        $result_system .= ($result_system ? ' | ' : '') . "unknown>" . join(',', @unknown_names);
      }
    }
    $result_system .= " | memo>$data{'unit'}{$set_name}{'memo'}" if $memo_flag;
    if (defined $data{'unit'}{$set_name}{'ownerUserId'} && $data{'unit'}{$set_name}{'ownerUserId'} ne '') {
      $result_system .= ($result_system ? ' | ' : '') . "ownerUserId>$data{'unit'}{$set_name}{'ownerUserId'}";
    }
    $result_system .= ($result_system ? ' | ' : '') . "memoVisibility>$memo_visibility";
    $result_system .= " | url>$data{'unit'}{$set_name}{'url'}" if $url_flag;
    if ($::in{'game'} eq 'dx3') {
      $result_system .= ($result_system ? ' | ' : '') . "roundChecksB64>" . encode_dx3_json_base64($data{'unit'}{$set_name}{'roundChecks'});
      $result_system .= ($result_system ? ' | ' : '') . "roundChecksVisibility>$data{'unit'}{$set_name}{'roundChecksVisibility'}";
      $result_system .= ($result_system ? ' | ' : '') . "roundChecksLimitVisibility>$data{'unit'}{$set_name}{'roundChecksLimitVisibility'}";
      $result_system .= ($result_system ? ' | ' : '') . "modifiersB64>" . encode_dx3_json_base64($data{'unit'}{$set_name}{'modifiers'});
    }
    $result_system = 'unit:('.$result_system.')';
    $data{'unit'}{$set_name}{'status'} = \%new;
    $data{'unit'}{$set_name}{'sttnames'} = \@status;
  }
  $data{'unit'}{$set_name}{'color'} = $::in{'color'};
  
  print $FH decode('utf8', encode_json \%data);
  truncate($FH, tell($FH));
  close($FH);
  
  return ($result_info, $result_system);
}

sub sttCalc {
  my $type = shift; #ステータス名
  my $num  = shift; #入力値
  my $op   = shift; #+-*/=
  my $base = shift; #今の値
  my $break;
  
  if($num =~ s/!$//){ $break = 1; }
  if($op ne '=' && $op ne '*'){ $num =  $op.$num; }

  
  my @nums = split('/', $num, 2);
  my @base = split('/', $base, 2);
  my @diff;
  my @over;
  if($base[0] > $base[1]){ $break = 1; }
  foreach my $i (0 .. 1){
    next if $nums[$i] eq '';
    if($op eq '*'){
      my $total = calc($base[$i].'*'.$nums[$i]);
      $diff[$i] = $total - $base[$i];
      $base[$i] = $total;
    }
    elsif($op eq '=' && $nums[$i] =~ /^\*/){
      my $total = calc($base[$i].$nums[$i]);
      $diff[$i] = $total - $base[$i];
      $base[$i] = $total;
    }
    elsif($nums[$i] =~ /[+\-]/ && $op ne '='){
      $diff[$i] = calc($nums[$i]);
      $base[$i] = calc($base[$i]) + $diff[$i];
    }
    else {
      $diff[$i] = calc($nums[$i]) - $base[$i];
      $base[$i] = calc($nums[$i]);
    }
  }
  # 最大値頭打ち処理
  if(!$break && $base[1] ne '' && $base[0] > $base[1]){
    $over[0] = $base[0] - $base[1];
    if($over[0] > 0){
      $diff[0] -= $over[0];
    }
    $base[0] = $base[1];
  }
  foreach my $i (0..1){ $diff[$i] = ($diff[$i] >= 0 ? '+' : '') . $diff[$i] if ($diff[$i] ne ''); }
  
  return (join('/', @base), join('/', @diff)), $over[0];
}

sub parenthesisCalc {
  my $text = shift;
  while($text =~ s/\(([0-9\+\-\*\/]+?)\)/<calc>/i){
    my $calc = $1;
    if($calc eq ''){ return "" }
    if($calc !~ /[0-9]/i){ return "" }
    $calc = int(calc($calc));
    $text =~ s/<calc>/$calc/;
  }
  if($text =~ /\(.*?\)/){
    if($1 eq ''){ return "" }
    if($1 =~ /[^0-9]/){ return "" }
  }
  if($text =~ /\(|\)/){ return "" }
  return $text;
}
sub diceInStatusCommand {
  my $text = shift;
  my @codes; my @dice; my @total; my $rolleds;
  if($text =~ /([0-9]+)[DＤ]([0-9]*)/i){
    require './lib/pl/dice.pl';
    my $i = 0;
    while($text =~ s/([0-9]+)[DＤ]([0-9]*)/<dice$i>/i){
      my ($code,$total,$rolled) = dice($1,$2);
      $rolled =~ s/!!|\.{3}//;
      push(@codes, "$code");
      push(@dice, "$total\[$rolled\]");
      push(@total, $total);
      $i++;
    }
    $rolleds = $text;
    foreach(0..$i){
      $text =~ s/<dice$_>/$total[$_]/;
      $rolleds =~ s/<dice$_>/$dice[$_]/;
    }
    $rolleds =~ s/^([0-9]+)\[[0-9]+\]\s?$/$1/;
  }
  if(@codes){ return $text, join(',',@codes).' → '.$rolleds; }
  else { return $text; }
}

# チャットパレット ----------
sub paletteUpdate {
  my $set_name = shift;
  my $set_text = shift;
  
  sysopen(my $FH, $dir.'room.dat', O_RDWR) or error "room.datが開けません";
  flock($FH, 2);
  my %data = %{ decode_json(encode('utf8', (join '', <$FH>))) };
  seek($FH, 0, 0);
  
  $set_text =~ s/&lt;/</g;
  $set_text =~ s/&gt;/>/g;
  $data{'unit'}{$set_name}{'palette'} = $set_text;
  
  print $FH decode('utf8', encode_json \%data);
  truncate($FH, tell($FH));
  close($FH);
}

# 発言者画像の設定 ----------
sub pictureSettingsUpdate {
  my $unitName = shift;
  my $encodedSettings = shift;

  sysopen(my $FH, $dir.'room.dat', O_RDWR) or error "room.datが開けません";
  flock($FH, 2);
  my %data = %{ decode_json(encode('utf8', (join '', <$FH>))) };
  seek($FH, 0, 0);

  $data{'unit'}{$unitName}{'pictures'} = $encodedSettings;

  print $FH decode('utf8', encode_json \%data);
  truncate($FH, tell($FH));
  close($FH);
}

1;




