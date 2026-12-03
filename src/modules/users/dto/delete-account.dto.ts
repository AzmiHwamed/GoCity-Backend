import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class DeleteAccountDto {
  @ApiProperty({
    description: 'The current password, to confirm it is really you',
    example: 'Str0ngPass!',
  })
  @IsString()
  @IsNotEmpty({ message: 'Enter your password to delete your account' })
  @MaxLength(200)
  password: string;
}
